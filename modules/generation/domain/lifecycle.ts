import type { ItemStatus, JobStatus } from '../contracts';

/** Allowed item transitions. Anything else is a bug (or a duplicate job) and is ignored. */
const TRANSITIONS: Record<ItemStatus, readonly ItemStatus[]> = {
  blocked: ['queued', 'cancelled', 'failed'],
  queued: ['dispatching', 'cancelled', 'failed'],
  dispatching: ['provider_pending', 'storing', 'queued', 'failed'],
  provider_pending: ['storing', 'queued', 'failed'],
  storing: ['succeeded', 'queued', 'failed'],
  succeeded: [],
  failed: [],
  cancelled: [],
};

export const TERMINAL_ITEM_STATUSES: readonly ItemStatus[] = ['succeeded', 'failed', 'cancelled'];
export const IN_FLIGHT_STATUSES: readonly ItemStatus[] = ['dispatching', 'provider_pending', 'storing'];
/** Not started yet: can still be cancelled, and their credits are still held. */
export const WAITING_STATUSES: readonly ItemStatus[] = ['blocked', 'queued'];

export function canTransition(from: ItemStatus, to: ItemStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

export const isTerminal = (status: ItemStatus) => TERMINAL_ITEM_STATUSES.includes(status);

/** Job status follows from its items. */
export function deriveJobStatus(counts: Partial<Record<ItemStatus, number>>): JobStatus {
  const n = (s: ItemStatus) => counts[s] ?? 0;
  const total = Object.values(counts).reduce((a, b) => a + (b ?? 0), 0);
  const done = n('succeeded') + n('failed') + n('cancelled');
  if (total === 0) return 'queued';
  if (done < total) return n('queued') + n('blocked') === total ? 'queued' : 'running';
  if (n('succeeded') === total) return 'completed';
  if (n('cancelled') === total) return 'cancelled';
  if (n('succeeded') === 0) return n('failed') > 0 ? 'failed' : 'cancelled';
  return 'partially_failed';
}

export type FailureKind =
  | 'rate_limited'
  | 'unavailable'
  | 'uncertain'
  | 'content_policy'
  | 'invalid_request'
  | 'auth'
  | 'internal';

export const MAX_ATTEMPTS = 3;
export const MAX_UNCERTAIN_RETRIES = 1;

export type FailureDecision =
  | { action: 'retry'; delayMs: number; uncertain: boolean }
  | { action: 'fail'; code: string; message: string };

/**
 * What to do after a failed attempt. `attempts` = attempts made so far (including this one).
 * Uncertain outcomes may already be billed by the provider: at most one retry, and the user is
 * never charged twice (the credit hold is per item, not per attempt).
 */
export function decideFailure(
  kind: FailureKind,
  attempts: number,
  uncertainRetries: number,
  retryAfterMs?: number,
): FailureDecision {
  const backoff = Math.min(60_000, 5_000 * 2 ** (attempts - 1));
  switch (kind) {
    case 'content_policy':
      return {
        action: 'fail',
        code: 'CONTENT_BLOCKED',
        message: 'The AI model declined this image. Try another template, scene or wording.',
      };
    case 'invalid_request':
    case 'auth':
      return {
        action: 'fail',
        code: 'MODEL_ERROR',
        message: 'This model could not handle the request. Try another model.',
      };
    case 'uncertain':
      if (uncertainRetries < MAX_UNCERTAIN_RETRIES && attempts < MAX_ATTEMPTS) {
        return { action: 'retry', delayMs: backoff, uncertain: true };
      }
      break;
    default:
      if (attempts < MAX_ATTEMPTS) return { action: 'retry', delayMs: retryAfterMs ?? backoff, uncertain: false };
  }
  return {
    action: 'fail',
    code: 'PROVIDER_UNAVAILABLE',
    message: 'The AI model is not responding right now. Your credits were returned; try again in a few minutes.',
  };
}
