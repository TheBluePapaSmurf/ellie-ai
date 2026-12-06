import { describe, expect, it } from 'vitest';
import { FREE_REVISIONS_PER_IMAGE } from '../contracts';
import { deriveJobStatusWithRevisions, revisionsLeft } from '../domain/revisions';

describe('revision allowance', () => {
  it('gives three free revisions per image; failed or cancelled ones do not count', () => {
    expect(FREE_REVISIONS_PER_IMAGE).toBe(3);
    expect(revisionsLeft([])).toBe(3);
    expect(revisionsLeft(['succeeded', 'failed', 'cancelled'])).toBe(2);
    expect(revisionsLeft(['succeeded', 'queued', 'dispatching'])).toBe(0);
    expect(revisionsLeft(['succeeded', 'succeeded', 'succeeded', 'succeeded'])).toBe(0);
  });

  it('a finished job runs again while a revision is made; a failed revision does not fail the job', () => {
    expect(deriveJobStatusWithRevisions({ succeeded: 3 }, { queued: 1 })).toBe('running');
    expect(deriveJobStatusWithRevisions({ succeeded: 3 }, { failed: 1 })).toBe('completed');
    expect(deriveJobStatusWithRevisions({ succeeded: 1, failed: 1 }, { succeeded: 1 })).toBe('partially_failed');
    expect(deriveJobStatusWithRevisions({ queued: 2 }, {})).toBe('queued');
  });
});
