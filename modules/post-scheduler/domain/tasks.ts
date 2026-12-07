import type { ScheduledPostStatus } from '../contracts';

/** Stored statuses (expired is derived: the drop's images are gone). */
export type StoredStatus = Exclude<ScheduledPostStatus, 'expired'>;

/** What the user sees: an unscheduled task of an expired drop can't be scheduled anymore. */
export function shownStatus(status: string, expiresAt: Date, now: Date): ScheduledPostStatus {
  if ((status === 'waiting' || status === 'claimed') && expiresAt.getTime() <= now.getTime()) return 'expired';
  return status as ScheduledPostStatus;
}

/** Status after a failed attempt: back in the queue until attempts run out. */
export function afterFailure(attempts: number, maxAttempts: number): StoredStatus {
  return attempts >= maxAttempts ? 'failed' : 'waiting';
}
