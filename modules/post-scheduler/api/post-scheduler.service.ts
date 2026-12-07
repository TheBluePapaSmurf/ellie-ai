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
  type ClaimResultDto,
  type ScheduledPostDto,
  type SchedulerStatusDto,
  type TaskResultInput,
} from '../contracts';
import { nextFreeSlot, planSlots, type SlotRules } from '../domain/slots';
import { afterFailure, shownStatus } from '../domain/tasks';

const MINUTE = 60_000;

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

  async claim(userId: string): Promise<ClaimResultDto> {
    const drop = await this.daily.completeDrop(userId);
    if (!drop) return { state: 'idle', task: null };
    const now = this.clock.now();
    if (drop.expiresAt <= now) return { state: 'idle', task: null };
    await this.ensureTasks(userId, drop, now);

    // A few tries: another tab of the same user may win a race for the same task.
    for (let round = 0; round < 3; round++) {
      const next = await this.db.scheduledPost.findFirst({
        where: {
          userId,
          runId: drop.runId,
          attempts: { lt: MAX_ATTEMPTS },
          OR: [{ status: 'waiting' }, { status: 'claimed', leaseUntil: { lt: now } }],
        },
        orderBy: { scheduledAt: 'asc' },
        select: ROW_SELECT,
      });
      if (!next) return { state: 'done', task: null };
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
        state: 'task',
        task: {
          id: next.id,
          productName: post.productName,
          scheduledAt: scheduledAt.toISOString(),
          caption: post.caption,
          hashtags: post.hashtags,
          tiktokProductId: post.tiktokProductId,
          images: post.images,
          attempt: next.attempts + 1,
        },
      };
    }
    return { state: 'idle', task: null };
  }

  async report(userId: string, taskId: string, input: TaskResultInput): Promise<ScheduledPostDto> {
    const row = await this.db.scheduledPost.findFirst({ where: { id: taskId, userId }, select: ROW_SELECT });
    if (!row) throw new NotFoundError('Scheduled post', taskId);
    if (row.status !== 'claimed') throw new ConflictError('This post isn’t being scheduled right now');
    const data =
      input.outcome === 'scheduled'
        ? {
            status: input.savedAs === 'draft' ? 'draft' : 'scheduled',
            productLinked: input.productLinked,
            leaseUntil: null,
            // Scheduled without a product link: keep why, so it shows with the post.
            step: input.productLinked || !input.linkProblem ? null : 'product-link',
            error: input.productLinked ? null : (input.linkProblem ?? null),
          }
        : input.outcome === 'blocked'
          ? { status: 'waiting', attempts: Math.max(0, row.attempts - 1), leaseUntil: null, step: input.step, error: input.error }
          : { status: afterFailure(row.attempts, MAX_ATTEMPTS), leaseUntil: null, step: input.step, error: input.error };
    const updated = await this.db.scheduledPost.update({ where: { id: row.id }, data, select: ROW_SELECT });
    return this.toDto(updated, this.clock.now());
  }

  async status(userId: string): Promise<SchedulerStatusDto> {
    const latest = await this.db.scheduledPost.findFirst({ where: { userId }, orderBy: { createdAt: 'desc' }, select: { runId: true } });
    if (!latest) return { runId: null, posts: [] };
    const rows = await this.db.scheduledPost.findMany({ where: { userId, runId: latest.runId }, orderBy: { scheduledAt: 'asc' }, select: ROW_SELECT });
    const now = this.clock.now();
    return { runId: latest.runId, posts: rows.map((row) => this.toDto(row, now)) };
  }

  /** Creates the drop's tasks once (unique entry id: concurrent claims can't duplicate them). */
  private async ensureTasks(userId: string, drop: CompleteDailyDrop, now: Date): Promise<void> {
    const existing = await this.db.scheduledPost.count({ where: { userId, runId: drop.runId } });
    if (existing > 0) return;
    // The whole drop goes on the next local day. A time that later slips (nextFreeSlot) moves to the
    // earliest free moment from then on: it is already on or after that day.
    const times = planSlots(drop.posts.length, now, drop.runId, { ...this.rules(drop.timezone), startDay: SCHEDULE_DAY_OFFSET });
    await this.db.scheduledPost.createMany({
      skipDuplicates: true,
      data: [
        ...drop.posts.map((post, i) => ({
          id: newId(),
          userId,
          runId: drop.runId,
          entryId: post.entryId,
          productName: post.productName,
          status: 'waiting',
          scheduledAt: times[i]!,
          expiresAt: drop.expiresAt,
        })),
        ...drop.unusable.map((entry) => ({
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

  /** The task's own time, or (when that has come too close) the earliest free time of the drop. */
  private async timeStillAhead(userId: string, drop: CompleteDailyDrop, taskId: string, current: Date, now: Date): Promise<Date | null> {
    if (current.getTime() >= now.getTime() + MIN_LEAD_MINUTES * MINUTE) return current;
    const others = await this.db.scheduledPost.findMany({
      where: { userId, runId: drop.runId, id: { not: taskId }, status: { in: ['waiting', 'claimed', 'scheduled', 'draft'] } },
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
      startHour: SCHEDULE_WINDOW.startHour,
      endHour: SCHEDULE_WINDOW.endHour,
      gapMinutes: MIN_GAP_MINUTES,
      stepMinutes: SLOT_STEP_MINUTES,
      leadMinutes: MIN_LEAD_MINUTES,
      maxDays: MAX_DAYS_AHEAD,
    };
  }

  private toDto(
    row: { id: string; entryId: string; productName: string; status: string; scheduledAt: Date; attempts: number; expiresAt: Date; productLinked: boolean | null; step: string | null; error: string | null },
    now: Date,
  ): ScheduledPostDto {
    return {
      id: row.id,
      entryId: row.entryId,
      productName: row.productName,
      status: shownStatus(row.status, row.expiresAt, now),
      scheduledAt: row.scheduledAt.toISOString(),
      productLinked: row.productLinked,
      attempts: row.attempts,
      step: row.step,
      error: row.error,
    };
  }
}
