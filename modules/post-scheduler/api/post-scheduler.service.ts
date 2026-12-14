import { Inject, Injectable } from '@nestjs/common';
import { ConflictError, NotFoundError, newId, type Clock } from '@ellie/core';
import type { DbClient } from '@ellie/db';
import { DAILY_POSTS, type CompleteDailyDrop, type DailyPosts } from '@ellie/mod-daily/contracts';
import { CLOCK, DB } from '@ellie/nest-kit';
import {
  LEASE_MINUTES,
  MAX_ATTEMPTS,
  MAX_DAYS_AHEAD,
  MIN_GAP_MINUTES,
  MIN_LEAD_MINUTES,
  SCHEDULE_DAY_OFFSET,
  SCHEDULE_WINDOW,
  SLOT_STEP_MINUTES,
  type ClaimInput,
  type ClaimResultDto,
  type DropOverviewDto,
  type ScheduledPostDto,
  type SchedulerStatusDto,
  type TaskResultInput,
} from '../contracts';
import { freePlannedSlot, nextFreeSlot, planSlots, spreadPick, zonedTime, type SlotRules } from '../domain/slots';

/** The local calendar date (YYYY-MM-DD) of a moment in a time zone. */
function localDate(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}
import { afterFailure, shownStatus } from '../domain/tasks';

const MINUTE = 60_000;
/** Posts that hold (or may hold) a time in TikTok: new times keep their distance from these. */
const PLANNED_STATUSES = ['waiting', 'claimed', 'scheduled', 'draft', 'unconfirmed'];

type ClaimedTask = NonNullable<ClaimResultDto['task']>;

/** A task the extension may take now: waiting, or claimed by a lease that ran out. */
function claimable(now: Date) {
  return { attempts: { lt: MAX_ATTEMPTS }, OR: [{ status: 'waiting' }, { status: 'claimed', leaseUntil: { lt: now } }] };
}

const ROW_SELECT = {
  id: true,
  entryId: true,
  productName: true,
  status: true,
  scheduledAt: true,
  attempts: true,
  leaseUntil: true,
  expiresAt: true,
  productLinked: true,
  music: true,
  musicProblem: true,
  step: true,
  error: true,
} as const;

/**
 * Hands finished Daily Drop posts to the user's Chrome extension one at a time. The tasks of a drop
 * (with their random times) are created once, when the drop is complete; claims are leases, so a
 * closed browser or crashed tab never loses a post. The database is the source of truth.
 */
@Injectable()
export class PostSchedulerService {
  constructor(
    @Inject(DB) private readonly db: DbClient,
    @Inject(DAILY_POSTS) private readonly daily: DailyPosts,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /**
   * Unfinished posts of an earlier drop go first: the next day's drop starts just after midnight
   * (extension) and may still be generating, but yesterday's posts stay claimable until their drop
   * expires. Then the newest complete drop.
   * `now` ("Plan the drop now" in the extension): the newest drop also while it is still being
   * made, with the posts that are finished; the rest get their tasks once they are done.
   */
  async claim(userId: string, options: ClaimInput = {}): Promise<ClaimResultDto> {
    const now = this.clock.now();
    if (options.retry) await this.retryFailed(userId, now);
    const leftovers = await this.db.scheduledPost.findMany({
      where: { userId, expiresAt: { gt: now }, ...claimable(now) },
      orderBy: { scheduledAt: 'asc' },
      distinct: ['runId'],
      select: { runId: true },
    });
    for (const { runId } of leftovers) {
      // Its tasks exist already (maybe from a "now" claim while it was still being made).
      const drop = await this.daily.completeDrop(userId, runId, { partial: true });
      if (!drop || drop.expiresAt <= now) continue;
      const task = await this.claimFrom(userId, drop, now);
      if (task) return { state: 'task', task };
    }

    const drop = await this.daily.completeDrop(userId, undefined, { partial: options.now === true });
    if (!drop || drop.expiresAt <= now) return { state: 'idle', task: null };
    await this.ensureTasks(userId, drop, now);
    const task = await this.claimFrom(userId, drop, now);
    if (task) return { state: 'task', task };
    if (drop.inProgress > 0) return { state: 'idle', task: null };
    const where = { userId, runId: drop.runId };
    // Claimable again, or still being made under a running lease: not finished yet.
    const busy = await this.db.scheduledPost.count({ where: { ...where, OR: [claimable(now), { status: 'claimed', leaseUntil: { gte: now } }] } });
    if (busy > 0) return { state: 'idle', task: null };
    // Failed, unconfirmed, or a last attempt that lapsed without a result: look at these in TikTok Studio.
    const needsCheck = await this.db.scheduledPost.count({ where: { ...where, status: { in: ['failed', 'unconfirmed', 'claimed', 'waiting'] } } });
    return { state: 'done', task: null, needsCheck };
  }

  /**
   * "Plan the drop now" is the user asking to try again: posts that ran out of attempts (e.g. TikTok
   * Studio didn't finish in time) get a fresh round. Only `failed`: an `unconfirmed` post may already
   * exist in TikTok and is never handed out again. The extension sends `retry` only for the button
   * press, so a post that keeps failing gets one round per press, never an endless loop.
   */
  private async retryFailed(userId: string, now: Date): Promise<void> {
    await this.db.scheduledPost.updateMany({
      where: { userId, status: 'failed', expiresAt: { gt: now } },
      data: { status: 'waiting', attempts: 0, leaseUntil: null, step: null, error: null },
    });
  }

  /** Leases the drop's next task, or null when it has none left (or lost every race). */
  private async claimFrom(userId: string, drop: CompleteDailyDrop, now: Date): Promise<ClaimedTask | null> {
    // A few tries: another tab of the same user may win a race for the same task.
    for (let round = 0; round < 3; round++) {
      const next = await this.db.scheduledPost.findFirst({
        where: { userId, runId: drop.runId, ...claimable(now) },
        orderBy: { scheduledAt: 'asc' },
        select: ROW_SELECT,
      });
      if (!next) return null;
      const post = drop.posts.find((p) => p.entryId === next.entryId);
      if (!post) {
        await this.db.scheduledPost.update({ where: { id: next.id }, data: { status: 'skipped', error: 'The post is no longer available' } });
        continue;
      }
      const scheduledAt = await this.timeStillAhead(userId, drop, next.id, next.scheduledAt, now);
      if (!scheduledAt) {
        await this.db.scheduledPost.update({ where: { id: next.id }, data: { status: 'failed', error: 'No free time left to schedule this post' } });
        continue;
      }
      const { count } = await this.db.scheduledPost.updateMany({
        where: { id: next.id, status: next.status, attempts: next.attempts },
        data: { status: 'claimed', attempts: { increment: 1 }, leaseUntil: new Date(now.getTime() + LEASE_MINUTES * MINUTE), scheduledAt },
      });
      if (count === 0) continue;
      return {
        id: next.id,
        productName: post.productName,
        scheduledAt: scheduledAt.toISOString(),
        caption: post.caption,
        hashtags: post.hashtags,
        tiktokProductId: post.tiktokProductId,
        images: post.images,
        attempt: next.attempts + 1,
      };
    }
    return null;
  }

  async report(userId: string, taskId: string, input: TaskResultInput): Promise<ScheduledPostDto> {
    const row = await this.db.scheduledPost.findFirst({ where: { id: taskId, userId }, select: ROW_SELECT });
    if (!row) throw new NotFoundError('Scheduled post', taskId);
    if (row.status !== 'claimed') throw new ConflictError('This post isn’t being scheduled right now');
    // Diagnostics: which extension reported, and what it saw in TikTok’s description field.
    const seen = { extensionVersion: input.extensionVersion ?? null, ...(input.outcome === 'scheduled' ? { descriptionSeen: input.description ?? null } : {}) };
    const data =
      input.outcome === 'scheduled'
        ? {
            status: input.savedAs === 'draft' ? 'draft' : 'scheduled',
            productLinked: input.productLinked,
            music: input.music || null,
            musicProblem: input.music ? null : (input.musicProblem ?? null),
            leaseUntil: null,
            // Scheduled without a product link: keep why, so it shows with the post.
            step: input.productLinked || !input.linkProblem ? null : 'product-link',
            error: input.productLinked ? null : (input.linkProblem ?? null),
          }
        : input.outcome === 'blocked'
          ? { status: 'waiting', attempts: Math.max(0, row.attempts - 1), leaseUntil: null, step: input.step, error: input.error }
          : { status: afterFailure(row.attempts, MAX_ATTEMPTS, input.step), leaseUntil: null, step: input.step, error: input.error };
    const updated = await this.db.scheduledPost.update({ where: { id: row.id }, data: { ...data, ...seen }, select: ROW_SELECT });
    return this.toDto(updated, this.clock.now());
  }

  async status(userId: string): Promise<SchedulerStatusDto> {
    const latest = await this.db.scheduledPost.findFirst({ where: { userId }, orderBy: { createdAt: 'desc' }, select: { runId: true } });
    if (!latest) return { runId: null, posts: [] };
    const rows = await this.db.scheduledPost.findMany({ where: { userId, runId: latest.runId }, orderBy: { scheduledAt: 'asc' }, select: ROW_SELECT });
    const now = this.clock.now();
    return { runId: latest.runId, posts: rows.map((row) => this.toDto(row, now)) };
  }

  /**
   * The newest drop before planning it: how many posts, for which day, first and last time. Times
   * of posts that have tasks come from the tasks; the rest from the same plan `ensureTasks` uses.
   */
  async overview(userId: string): Promise<DropOverviewDto> {
    const empty: DropOverviewDto = { runId: null, runDate: null, planDate: null, timezone: null, total: 0, toPlan: 0, inProgress: 0, scheduled: 0, drafts: 0, failed: 0, unconfirmed: 0, unusable: 0, firstAt: null, lastAt: null };
    const now = this.clock.now();
    const drop = await this.daily.completeDrop(userId, undefined, { partial: true });
    if (!drop || drop.expiresAt <= now) return empty;
    const rows = await this.db.scheduledPost.findMany({ where: { userId, runId: drop.runId }, select: { entryId: true, status: true, scheduledAt: true, expiresAt: true } });
    const byEntry = new Map(rows.map((row) => [row.entryId, row]));
    const count = (status: string) => rows.filter((row) => shownStatus(row.status, row.expiresAt, now) === status).length;
    const unusable = new Set([...drop.unusable.map((u) => u.entryId), ...rows.filter((r) => r.status === 'skipped').map((r) => r.entryId)]);
    const fresh = drop.posts.filter((p) => !byEntry.has(p.entryId) && !unusable.has(p.entryId));
    const open = rows.filter((row) => row.status === 'waiting' || row.status === 'claimed' || row.status === 'failed');
    const plan = planSlots(rows.length + fresh.length + drop.unusable.filter((u) => !byEntry.has(u.entryId)).length + drop.inProgress, zonedTime(drop.runDate, 12, 0, drop.timezone), drop.runId, {
      ...this.rules(drop.timezone),
      startDay: SCHEDULE_DAY_OFFSET,
    });
    // Posts without a task yet: the plan's times (spread like ensureTasks; beside existing tasks, its free times).
    const taken = new Set(rows.map((row) => row.scheduledAt.getTime()));
    const freshTimes = rows.length === 0 ? spreadPick(plan, fresh.length) : plan.filter((at) => !taken.has(at.getTime())).slice(0, fresh.length);
    const times = [...open.map((row) => row.scheduledAt), ...freshTimes].sort((a, b) => a.getTime() - b.getTime());
    const known = new Set([...drop.posts.map((p) => p.entryId), ...drop.unusable.map((u) => u.entryId), ...rows.map((r) => r.entryId)]);
    return {
      runId: drop.runId,
      runDate: drop.runDate,
      planDate: plan[0] ? localDate(plan[0], drop.timezone) : null,
      timezone: drop.timezone,
      total: known.size + drop.inProgress - unusable.size,
      toPlan: fresh.length + rows.filter((row) => row.status === 'waiting').length + count('failed'),
      inProgress: drop.inProgress,
      scheduled: count('scheduled'),
      drafts: count('draft'),
      failed: count('failed'),
      unconfirmed: count('unconfirmed'),
      unusable: unusable.size,
      firstAt: times[0]?.toISOString() ?? null,
      lastAt: times.at(-1)?.toISOString() ?? null,
    };
  }

  /**
   * Creates a task for every post of the drop that has none yet (unique entry id: concurrent claims
   * can't duplicate them). The times come from ONE plan for the whole drop (every entry, also those
   * still being made), spread evenly over the next local day. Normally all posts at once; after a
   * "now" claim on an unfinished drop, the finished posts get times spread over that plan, and the
   * posts finished later fill the planned times that are still free.
   */
  private async ensureTasks(userId: string, drop: CompleteDailyDrop, now: Date): Promise<void> {
    const existing = await this.db.scheduledPost.findMany({ where: { userId, runId: drop.runId }, select: { entryId: true } });
    const known = new Set(existing.map((t) => t.entryId));
    const posts = drop.posts.filter((p) => !known.has(p.entryId));
    const unusable = drop.unusable.filter((u) => !known.has(u.entryId));
    if (posts.length === 0 && unusable.length === 0) return;
    // The whole drop goes on the next local day after the drop's date. Counted from the drop's own
    // date (not from now), so the plan is the same at every claim.
    const rules = { ...this.rules(drop.timezone), startDay: SCHEDULE_DAY_OFFSET };
    const entries = existing.length + posts.length + unusable.length + drop.inProgress;
    const plan = planSlots(entries, zonedTime(drop.runDate, 12, 0, drop.timezone), drop.runId, rules);
    const times = existing.length === 0 ? spreadPick(plan, posts.length) : await this.slotsBeside(userId, posts.length, plan, now, drop.timezone);
    await this.db.scheduledPost.createMany({
      skipDuplicates: true,
      data: [
        ...posts.map((post, i) => ({
          id: newId(),
          userId,
          runId: drop.runId,
          entryId: post.entryId,
          productName: post.productName,
          status: 'waiting',
          scheduledAt: times[i]!,
          expiresAt: drop.expiresAt,
        })),
        ...unusable.map((entry) => ({
          id: newId(),
          userId,
          runId: drop.runId,
          entryId: entry.entryId,
          productName: entry.productName,
          status: 'skipped',
          scheduledAt: now,
          expiresAt: drop.expiresAt,
          error: entry.reason,
        })),
      ],
    });
  }

  /**
   * Times for posts added to a drop that already has tasks: the drop plan's first time that is still
   * free (apart from every planned post of any drop), else the roomiest free time.
   */
  private async slotsBeside(userId: string, count: number, plan: readonly Date[], now: Date, timeZone: string): Promise<Date[]> {
    const planned = await this.db.scheduledPost.findMany({
      where: { userId, status: { in: PLANNED_STATUSES }, scheduledAt: { gte: new Date(now.getTime() - MIN_GAP_MINUTES * MINUTE) } },
      select: { scheduledAt: true },
    });
    const taken = planned.map((p) => p.scheduledAt);
    const rules = this.rules(timeZone);
    return Array.from({ length: count }, () => {
      const at = freePlannedSlot(plan, taken, now, rules) ?? nextFreeSlot(taken, now, rules) ?? plan.at(-1)!;
      taken.push(at);
      return at;
    });
  }

  /**
   * The task's own time, or (when that has come too close) the earliest free time. Every drop of
   * the user counts: an earlier drop's posts may still be planned while the next one is handled.
   */
  private async timeStillAhead(userId: string, drop: CompleteDailyDrop, taskId: string, current: Date, now: Date): Promise<Date | null> {
    if (current.getTime() >= now.getTime() + MIN_LEAD_MINUTES * MINUTE) return current;
    const others = await this.db.scheduledPost.findMany({
      where: {
        userId,
        id: { not: taskId },
        status: { in: PLANNED_STATUSES },
        scheduledAt: { gte: new Date(now.getTime() - MIN_GAP_MINUTES * MINUTE) },
      },
      select: { scheduledAt: true },
    });
    return nextFreeSlot(
      others.map((o) => o.scheduledAt),
      now,
      this.rules(drop.timezone),
    );
  }

  private rules(timeZone: string): SlotRules {
    return {
      timeZone,
      startMinute: SCHEDULE_WINDOW.startMinute,
      endMinute: SCHEDULE_WINDOW.endMinute,
      gapMinutes: MIN_GAP_MINUTES,
      stepMinutes: SLOT_STEP_MINUTES,
      leadMinutes: MIN_LEAD_MINUTES,
      maxDays: MAX_DAYS_AHEAD,
    };
  }

  private toDto(
    row: { id: string; entryId: string; productName: string; status: string; scheduledAt: Date; attempts: number; expiresAt: Date; productLinked: boolean | null; music: string | null; musicProblem: string | null; step: string | null; error: string | null },
    now: Date,
  ): ScheduledPostDto {
    return {
      id: row.id,
      entryId: row.entryId,
      productName: row.productName,
      status: shownStatus(row.status, row.expiresAt, now),
      scheduledAt: row.scheduledAt.toISOString(),
      productLinked: row.productLinked,
      music: row.music,
      musicProblem: row.musicProblem,
      attempts: row.attempts,
      step: row.step,
      error: row.error,
    };
  }
}
