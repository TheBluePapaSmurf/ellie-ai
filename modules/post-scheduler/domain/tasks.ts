import type { ScheduledPostStatus } from '../contracts';

/** Stored statuses (expired is derived: the drop's images are gone). */
export type StoredStatus = Exclude<ScheduledPostStatus, 'expired'>;

/** What the user sees: an unscheduled task of an expired drop can't be scheduled anymore. */
export function shownStatus(status: string, expiresAt: Date, now: Date): ScheduledPostStatus {
  if ((status === 'waiting' || status === 'claimed') && expiresAt.getTime() <= now.getTime()) return 'expired';
  return status as ScheduledPostStatus;
}

/** The extension lost contact after the final Schedule / Save draft click: TikTok may have saved it. */
export const UNCONFIRMED_STEP = 'unconfirmed';

/**
 * Status after a failed attempt: back in the queue until attempts run out. An unconfirmed post is
 * never handed out again (it may exist in TikTok already: a second try would make it twice).
 */
export function afterFailure(attempts: number, maxAttempts: number, step?: string): StoredStatus {
  if (step === UNCONFIRMED_STEP) return 'unconfirmed';
  return attempts >= maxAttempts ? 'failed' : 'waiting';
}
