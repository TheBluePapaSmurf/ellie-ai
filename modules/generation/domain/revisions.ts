import { FREE_REVISIONS_PER_IMAGE, type ItemStatus, type JobStatus } from '../contracts';
import { IN_FLIGHT_STATUSES, WAITING_STATUSES, deriveJobStatus } from './lifecycle';

/**
 * Revisions ("Adjust" / "Regenerate") of a finished image. Each original image has a chain of
 * versions; a version counts toward the free allowance unless it failed or was cancelled (those
 * didn't give the user anything). After FREE_REVISIONS_PER_IMAGE the image can't be revised again.
 */
export function countsAsRevision(status: ItemStatus): boolean {
  return status !== 'failed' && status !== 'cancelled';
}

export function revisionsLeft(versionStatuses: readonly ItemStatus[]): number {
  return Math.max(0, FREE_REVISIONS_PER_IMAGE - versionStatuses.filter(countsAsRevision).length);
}

/**
 * Job status with revisions: the job's outcome follows its ORIGINAL items (a failed adjustment
 * doesn't make a finished job "partially failed"); while a revision is on its way it is running.
 */
export function deriveJobStatusWithRevisions(
  originals: Partial<Record<ItemStatus, number>>,
  revisions: Partial<Record<ItemStatus, number>>,
): JobStatus {
  const status = deriveJobStatus(originals);
  const active = [...WAITING_STATUSES, ...IN_FLIGHT_STATUSES].some((s) => (revisions[s] ?? 0) > 0);
  return active && ['completed', 'partially_failed', 'failed', 'cancelled'].includes(status) ? 'running' : status;
}
