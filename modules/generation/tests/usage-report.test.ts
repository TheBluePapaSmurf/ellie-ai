import { describe, expect, it } from 'vitest';
import { buildUsageReport, monthRange, usageKind, type UsageItem } from '../domain/usage-report';

let seq = 0;
const item = (over: Partial<UsageItem>): UsageItem => ({
  id: `item-${++seq}`,
  createdAt: new Date('2026-12-03T10:00:00Z'),
  status: 'succeeded',
  jobType: 'single',
  purpose: 'content',
  isRevision: false,
  modelKey: 'flare',
  creditTenths: 80,
  inputTokens: 1000,
  outputTokens: 4000,
  estimated: false,
  ...over,
});

const models = new Map([['flare', { name: 'GPT Image 2.5 Flare', order: 0 }]]);

describe('usage report', () => {
  it('covers a UTC month', () => {
    expect(monthRange('2026-12')).toEqual({ from: new Date('2026-12-01T00:00:00Z'), to: new Date('2027-01-01T00:00:00Z') });
  });

  it('names the kind: revisions first, then purpose, then job type', () => {
    expect(usageKind({ isRevision: true, purpose: 'daily', jobType: 'bulk' })).toBe('revision');
    expect(usageKind({ isRevision: false, purpose: 'avatar', jobType: 'single' })).toBe('avatar');
    expect(usageKind({ isRevision: false, purpose: 'daily', jobType: 'carousel' })).toBe('daily');
    expect(usageKind({ isRevision: false, purpose: 'content', jobType: 'carousel' })).toBe('carousel');
  });

  it('adds up per day: only finished images cost money, credits or euros per item', () => {
    const paid = item({ createdAt: new Date('2026-12-03T23:59:00Z') });
    const metered = item({ jobType: 'carousel', creditTenths: 80 });
    const failed = item({ status: 'failed', inputTokens: 500, outputTokens: 0 });
    const running = item({ status: 'storing', createdAt: new Date('2026-12-09T08:00:00Z') });
    const cancelled = item({ status: 'cancelled', inputTokens: 0, outputTokens: 0 });
    const report = buildUsageReport({
      month: '2026-12',
      now: new Date('2026-12-09T12:00:00Z'),
      items: [paid, metered, failed, running, cancelled],
      charges: new Map([[metered.id, 16_500]]),
      models,
      customPlan: true,
      firstMonth: '2026-11',
    });

    expect(report.days.map((d) => d.day)).toEqual(Array.from({ length: 9 }, (_, i) => `2026-12-0${i + 1}`));
    const third = report.days[2]!;
    expect(third).toMatchObject({ images: 2, failed: 1, inProgress: 0, credits: 8, eur: 0.02, inputTokens: 2500, outputTokens: 8000 });
    expect(third.byKind.map((k) => [k.kind, k.images])).toEqual([
      ['single', 1],
      ['carousel', 1],
    ]);
    expect(third.byModel).toEqual([expect.objectContaining({ displayName: 'GPT Image 2.5 Flare', order: 0, images: 2 })]);
    expect(report.days[8]).toMatchObject({ images: 0, inProgress: 1 });
    expect(report.days[0]).toMatchObject({ images: 0, byKind: [] });
    expect(report.totals).toMatchObject({ images: 2, failed: 1, inProgress: 1, credits: 8 });
    // A plan change within the month shows both money columns.
    expect(report.currencies).toEqual(['credits', 'eur']);
  });

  it('keeps euros exact until the total (fractions of a cent add up)', () => {
    const items = Array.from({ length: 3 }, () => item({}));
    const report = buildUsageReport({
      month: '2026-11',
      now: new Date('2026-12-09T12:00:00Z'),
      items: items.map((i) => ({ ...i, createdAt: new Date('2026-11-30T23:00:00Z') })),
      charges: new Map(items.map((i) => [i.id, 3_333])),
      models,
      customPlan: true,
      firstMonth: '2026-11',
    });
    expect(report.days).toHaveLength(30);
    expect(report.totals.eur).toBe(0.01);
    expect(report.totals.credits).toBe(0);
    expect(report.currencies).toEqual(['eur']);
  });

  it('a credit user without activity sees credits only', () => {
    const report = buildUsageReport({ month: '2026-12', now: new Date('2026-12-01T05:00:00Z'), items: [], charges: new Map(), models, customPlan: false, firstMonth: null });
    expect(report.days).toHaveLength(1);
    expect(report.currencies).toEqual(['credits']);
    expect(report.totals.images).toBe(0);
  });

  it('counts finished images whose cost was estimated (no token counts), per day, kind and model', () => {
    const report = buildUsageReport({
      month: '2026-12',
      now: new Date('2026-12-04T12:00:00Z'),
      items: [item({ estimated: true, inputTokens: 0, outputTokens: 0 }), item({}), item({ status: 'failed', estimated: true })],
      charges: new Map(),
      models,
      customPlan: false,
      firstMonth: '2026-12',
    });
    expect(report.days[2]).toMatchObject({ images: 2, estimated: 1, byKind: [expect.objectContaining({ kind: 'single', estimated: 1 })], byModel: [expect.objectContaining({ estimated: 1 })] });
    expect(report.totals.estimated).toBe(1);
  });

  it('snapshot: a month with credits, a custom-plan switch, estimates, failures and work in progress', () => {
    const at = (iso: string) => new Date(iso);
    const fixed: UsageItem[] = [
      { ...item({}), id: 'a1', createdAt: at('2026-12-01T09:00:00Z'), creditTenths: 41, inputTokens: 1015, outputTokens: 245 },
      { ...item({}), id: 'a2', createdAt: at('2026-12-01T09:05:00Z'), jobType: 'carousel', creditTenths: 39, inputTokens: 980, outputTokens: 250 },
      { ...item({}), id: 'a3', createdAt: at('2026-12-01T10:00:00Z'), isRevision: true, creditTenths: 0, inputTokens: 1100, outputTokens: 250, estimated: true },
      { ...item({}), id: 'b1', createdAt: at('2026-12-02T23:59:59Z'), purpose: 'daily', jobType: 'bulk', modelKey: 'gpt-image-2', creditTenths: 0, inputTokens: 1200, outputTokens: 260 },
      { ...item({}), id: 'b2', createdAt: at('2026-12-02T12:00:00Z'), status: 'failed', inputTokens: 400, outputTokens: 0 },
      { ...item({}), id: 'c1', createdAt: at('2026-12-03T08:00:00Z'), status: 'generating', inputTokens: 0, outputTokens: 0 },
      { ...item({}), id: 'c2', createdAt: at('2026-12-03T08:00:00Z'), status: 'cancelled', inputTokens: 0, outputTokens: 0 },
    ];
    const report = buildUsageReport({
      month: '2026-12',
      now: at('2026-12-03T18:00:00Z'),
      items: fixed,
      charges: new Map([['b1', 16_632]]),
      models: new Map([
        ['flare', { name: 'GPT Image 2.5 Flare', order: 0 }],
        ['gpt-image-2', { name: 'GPT Image 2', order: 1 }],
      ]),
      customPlan: true,
      firstMonth: '2026-11',
    });
    expect(report).toMatchSnapshot();
  });
});
