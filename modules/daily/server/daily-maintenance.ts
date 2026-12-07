import { newId } from '@ellie/core';
import type { DbClient } from '@ellie/db';
import type { GenerationJobs } from '@ellie/mod-generation/contracts';
import type { MediaRetention } from '@ellie/mod-media/contracts';
import type { Logger } from '@ellie/observability';
import { writeOutbox } from '@ellie/queue';
import { DAILY_TOPIC, type DailyJob } from '../contracts';
import { isDue } from '../domain/selection';
import type { DailyAccess } from './daily-access';

/** How long after expiry a drop is swept again (images of items that were still running). */
const LATE_SWEEP_MS = 24 * 60 * 60 * 1000;
const SWEEP_BATCH = 100;

/**
 * The periodic side of Daily Drops (worker tick): starts drops whose time has come and deletes
 * drops older than 24 hours. Both are safe to run repeatedly and on any schedule.
 */
export class DailyMaintenance {
  constructor(
    private readonly deps: {
      db: DbClient;
      jobs: GenerationJobs;
      retention: MediaRetention;
      /** Only admins and custom-plan customers get drops; other schedules wait (settings kept). */
      access: Pick<DailyAccess, 'allowedUsers'>;
      logger: Logger;
      now?: () => Date;
    },
  ) {}

  /**
   * Writes one `run` message per due schedule, in the same transaction that records the day
   * (lastRunDate), so a day is started once even when ticks overlap.
   */
  async startDue(): Promise<number> {
    const now = this.deps.now?.() ?? new Date();
    const schedules = await this.deps.db.dailySchedule.findMany({
      // Users whose extension starts the drop (after its showcase check) are left alone.
      where: { enabled: true, startBy: 'hour' },
      select: { userId: true, enabled: true, runHour: true, timezone: true, lastRunDate: true },
    });
    const due = schedules.flatMap((schedule) => {
      const runDate = isDue(schedule, now);
      return runDate ? [{ schedule, runDate }] : [];
    });
    const allowed = await this.deps.access.allowedUsers(due.map((d) => d.schedule.userId));
    let started = 0;
    for (const { schedule, runDate } of due) {
      if (!allowed.has(schedule.userId)) continue;
      if (await queueRun(this.deps.db, schedule.userId, runDate, schedule.lastRunDate, false)) started++;
    }
    if (started > 0) this.deps.logger.info({ started }, 'daily drops queued');
    return started;
  }

  /**
   * Deletes expired drops: cancels what hasn't started, removes every image (media hides them at
   * once and purges the files) and clears the captions. Entries stay as rotation history.
   * Runs expired in the last day are swept again for images that finished after the first sweep.
   */
  async sweepExpired(): Promise<number> {
    const { db, jobs, retention, logger } = this.deps;
    const now = this.deps.now?.() ?? new Date();
    const runs = await db.dailyRun.findMany({
      where: {
        expiresAt: { lte: now },
        OR: [{ status: { not: 'expired' } }, { expiresAt: { gt: new Date(now.getTime() - LATE_SWEEP_MS) } }],
      },
      orderBy: { expiresAt: 'asc' },
      take: SWEEP_BATCH,
      select: { id: true, userId: true, status: true, entries: { select: { jobId: true } } },
    });
    for (const run of runs) {
      const jobIds = [...new Set(run.entries.flatMap((e) => (e.jobId ? [e.jobId] : [])))];
      try {
        if (run.status !== 'expired') {
          for (const job of await jobs.jobs(run.userId, jobIds)) {
            if (job.status === 'queued' || job.status === 'running') await jobs.cancel(run.userId, job.id);
          }
        }
        await retention.removeForJobs(run.userId, jobIds);
        if (run.status !== 'expired') {
          await db.$transaction([
            db.dailyEntry.updateMany({ where: { runId: run.id }, data: { caption: null, hashtags: [] } }),
            db.dailyRun.update({ where: { id: run.id }, data: { status: 'expired' } }),
          ]);
        }
      } catch (error) {
        logger.error({ err: error, runId: run.id }, 'daily drop sweep failed');
      }
    }
    return runs.filter((r) => r.status !== 'expired').length;
  }
}

/**
 * Records the day and writes the run message in one transaction. False when the day was already
 * taken (another tick, or "Run now"). Shared by the tick and the API's "Run now".
 */
export async function queueRun(db: DbClient, userId: string, runDate: string, lastRunDate: string | null, manual: boolean): Promise<boolean> {
  return db.$transaction(async (tx) => {
    const claimed = await tx.dailySchedule.updateMany({
      where: { userId, ...(lastRunDate === null ? { lastRunDate: null } : { lastRunDate }) },
      data: { lastRunDate: runDate },
    });
    if (claimed.count === 0) return false;
    const job: DailyJob = { type: 'run', userId, runDate, ...(manual ? { manual } : {}) };
    // Outbox dedupe keys become BullMQ job ids: no ':' allowed. One key per claim (the claim above
    // already makes a day start once): after "Clear today's drop" the same day may be claimed again,
    // and BullMQ would drop a finished job's id it still remembers.
    const key = `daily-${userId}-${runDate}-${newId()}`.replace(/[^A-Za-z0-9_-]/g, '-');
    await writeOutbox(tx, [{ topic: DAILY_TOPIC, dedupeKey: key, payload: job }]);
    return true;
  });
}
