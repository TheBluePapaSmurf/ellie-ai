import { describe, expect, it } from 'vitest';
import { TEMPLATES } from '@ellie/mod-templates/contracts';
import { fillDays, periodStart, presetsUsedByTemplates, sumCost, toModelOverview } from '../domain/overview';

const row = (modelKey: string, succeeded: number, failed: number, uncertain: number) => ({
  modelKey,
  provider: 'fake',
  inputTokens: 0,
  outputTokens: 0,
  attempts: succeeded + failed + uncertain,
  succeeded,
  failed,
  uncertain,
  avgDurationMs: 1000,
  p95DurationMs: 2000,
});

describe('admin overview', () => {
  it('estimates provider cost from succeeded and possibly billed attempts', () => {
    const models = new Map([
      ['a', { displayName: 'Model A', costPerImageUsd: 0.04 }],
      ['b', { displayName: 'Model B', costPerImageUsd: null }],
    ]);
    const [a, b] = toModelOverview([row('a', 10, 2, 1), row('b', 3, 0, 0)], models);
    expect(a).toMatchObject({ displayName: 'Model A', estimatedCostUsd: 0.44, successRate: 10 / 13 });
    expect(b).toMatchObject({ displayName: 'Model B', estimatedCostUsd: null });
    expect(sumCost([a!, b!])).toBe(0.44);
    expect(sumCost([b!])).toBeNull();
  });

  it('falls back to the key and reports no success rate without finished items', () => {
    const [unknown] = toModelOverview([row('gone', 0, 0, 0)], new Map());
    expect(unknown).toMatchObject({ displayName: 'gone', successRate: null, estimatedCostUsd: null });
  });

  it('lists which templates depend on each preset', () => {
    const used = presetsUsedByTemplates(TEMPLATES);
    for (const t of TEMPLATES) {
      for (const key of t.negativePresets) expect(used.get(`negative-prompts/${key}`)).toContain(t.name);
      for (const [category, key] of Object.entries(t.defaults)) if (key) expect(used.get(`${category}/${key}`)).toContain(t.name);
    }
    expect(used.size).toBeGreaterThan(0);
  });

  it('covers every day of the period, filling days without items with zeros', () => {
    const start = periodStart(3, new Date('2026-12-01T17:30:00Z'));
    expect(start.toISOString()).toBe('2026-11-29T00:00:00.000Z');
    expect(fillDays([{ day: '2026-11-30', succeeded: 4, failed: 1 }], start, 3)).toEqual([
      { day: '2026-11-29', succeeded: 0, failed: 0 },
      { day: '2026-11-30', succeeded: 4, failed: 1 },
      { day: '2026-12-01', succeeded: 0, failed: 0 },
    ]);
  });
});
