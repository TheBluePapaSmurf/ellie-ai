import { describe, expect, it } from 'vitest';
import { dropInProgress, entryInProgress, type DailyRunDto } from '../contracts';

type Entry = DailyRunDto['entries'][number];

function entry(status: Entry['status'], jobStatus: Entry['jobStatus'], caption: string | null = 'Caption'): Entry {
  return { status, jobStatus, caption } as Entry;
}

describe('dropInProgress', () => {
  it('is in progress while planning or while a job is still generating', () => {
    expect(dropInProgress({ status: 'planning', entries: [] })).toBe(true);
    expect(dropInProgress({ status: 'generating', entries: [entry('pending', null)] })).toBe(true);
    expect(dropInProgress({ status: 'generating', entries: [entry('queued', 'running')] })).toBe(true);
  });

  it('is finished when every job is done, also when a post never got its caption', () => {
    // The copywriter is best effort and runs before the jobs: a missing caption never comes.
    const run = { status: 'generating' as const, entries: [entry('queued', 'succeeded'), entry('queued', 'succeeded', null), entry('failed', null)] };
    expect(dropInProgress(run)).toBe(false);
    expect(run.entries.some(entryInProgress)).toBe(false);
  });
});
