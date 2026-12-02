import { describe, expect, it } from 'vitest';
import { canTransition, decideFailure, deriveJobStatus, MAX_ATTEMPTS } from '../domain/lifecycle';

describe('item transitions', () => {
  it('allows the happy path and recovery, never leaves a terminal state', () => {
    expect(canTransition('queued', 'dispatching')).toBe(true);
    expect(canTransition('dispatching', 'provider_pending')).toBe(true);
    expect(canTransition('provider_pending', 'storing')).toBe(true);
    expect(canTransition('storing', 'succeeded')).toBe(true);
    expect(canTransition('provider_pending', 'queued')).toBe(true);
    expect(canTransition('succeeded', 'queued')).toBe(false);
    expect(canTransition('cancelled', 'dispatching')).toBe(false);
    expect(canTransition('dispatching', 'cancelled')).toBe(false);
  });

  it('lets a blocked slide start, fail or be cancelled, but never skip the queue', () => {
    expect(canTransition('blocked', 'queued')).toBe(true);
    expect(canTransition('blocked', 'failed')).toBe(true);
    expect(canTransition('blocked', 'cancelled')).toBe(true);
    expect(canTransition('blocked', 'dispatching')).toBe(false);
    expect(canTransition('queued', 'blocked')).toBe(false);
  });
});

describe('deriveJobStatus', () => {
  it('follows the items', () => {
    expect(deriveJobStatus({ queued: 2 })).toBe('queued');
    expect(deriveJobStatus({ queued: 1, blocked: 2 })).toBe('queued');
    expect(deriveJobStatus({ dispatching: 1, blocked: 2 })).toBe('running');
    expect(deriveJobStatus({ succeeded: 1, blocked: 2 })).toBe('running');
    expect(deriveJobStatus({ queued: 1, dispatching: 1 })).toBe('running');
    expect(deriveJobStatus({ succeeded: 2 })).toBe('completed');
    expect(deriveJobStatus({ succeeded: 1, failed: 1 })).toBe('partially_failed');
    expect(deriveJobStatus({ failed: 2 })).toBe('failed');
    expect(deriveJobStatus({ cancelled: 2 })).toBe('cancelled');
    expect(deriveJobStatus({ succeeded: 1, cancelled: 1 })).toBe('partially_failed');
  });
});

describe('decideFailure', () => {
  it('retries transient errors with backoff, up to the attempt limit', () => {
    expect(decideFailure('rate_limited', 1, 0)).toMatchObject({ action: 'retry', uncertain: false });
    expect(decideFailure('unavailable', 2, 0)).toMatchObject({ action: 'retry', delayMs: 10_000 });
    expect(decideFailure('unavailable', MAX_ATTEMPTS, 0)).toMatchObject({ action: 'fail', code: 'PROVIDER_UNAVAILABLE' });
  });

  it('retries an uncertain (possibly billed) call at most once', () => {
    expect(decideFailure('uncertain', 1, 0)).toMatchObject({ action: 'retry', uncertain: true });
    expect(decideFailure('uncertain', 2, 1)).toMatchObject({ action: 'fail' });
  });

  it('never retries permanent errors', () => {
    expect(decideFailure('content_policy', 1, 0)).toMatchObject({ action: 'fail', code: 'CONTENT_BLOCKED' });
    expect(decideFailure('invalid_request', 1, 0)).toMatchObject({ action: 'fail', code: 'MODEL_ERROR' });
  });
});
