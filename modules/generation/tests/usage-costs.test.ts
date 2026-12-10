/**
 * Account page per funding type: a custom plan sees its costs per kind (cards, chart, day lines);
 * a subscriber with the very same images sees the credit overview as before, without cloud costs.
 */
import { describe, expect, it } from 'vitest';
import { buildUsageReport, type MonthCosts, type UsageItem } from '../domain/usage-report';
import { costBars, costCards, dayCostLines, dayTotalEur } from '../ui/usage-costs';

let seq = 0;
const item = (over: Partial<UsageItem> = {}): UsageItem => ({
  id: `item-${++seq}`,
  createdAt: new Date('2026-12-09T10:00:00Z'),
  status: 'succeeded',
  jobType: 'single',
  purpose: 'content',
  isRevision: false,
  modelKey: 'flare',
  creditTenths: 30,
  inputTokens: 1_100,
  outputTokens: 159,
  estimated: false,
  ...over,
});
const models = new Map([['flare', { name: 'GPT Image 2.5 Flare', order: 0 }]]);
const items = [item(), item(), item({ createdAt: new Date('2026-12-10T09:00:00Z') }), item({ status: 'failed' })];
const now = new Date('2026-12-10T12:00:00Z');

const costs: MonthCosts = {
  cloud: [
    // 9 Dec: 0.4 GiB held, 1.2 GiB downloaded, 35 minutes of compute.
    { day: '2026-12-09', storageGibDays: 0.4, egressGib: 1.2, computeSeconds: 2_100, storageMicros: 7_400, egressMicros: 140_000, computeMicros: 50_000 },
  ],
  platform: { priceMicros: 12_500_000, days: 31, daysInMonth: 31 },
  monthlyCapEur: 50,
  heldMicros: 90_000,
};

const report = (customPlan: boolean, month = '2026-12') =>
  buildUsageReport({
    month,
    now,
    items: items.map((i) => ({ ...i, createdAt: month === '2026-12' ? i.createdAt : new Date(`${month}-09T10:00:00Z`) })),
    // A custom plan's images carry their usage charge (€0.05 each); a subscriber's are paid in credits.
    charges: customPlan ? new Map(items.filter((i) => i.status === 'succeeded').map((i) => [i.id, 50_000])) : new Map(),
    models,
    customPlan,
    firstMonth: '2026-11',
    costs: customPlan ? costs : null,
  });

describe('account page: custom plan vs subscriber', () => {
  it('a subscriber sees the credit overview, without costs or cloud usage', () => {
    const subscriber = report(false);
    expect(subscriber.costs).toBeUndefined();
    expect(subscriber.days.some((d) => 'cloud' in d)).toBe(false);
    expect(subscriber.currencies).toEqual(['credits']);
    expect({ totals: subscriber.totals, day9: subscriber.days[8] }).toMatchSnapshot();
  });

  it('a custom plan sees AI generation, cloud costs, the platform fee and the total against the cap', () => {
    const custom = report(true);
    expect(custom.currencies).toEqual(['eur']);
    expect(custom.costs).toMatchSnapshot();
    expect(custom.costs).toMatchObject({
      aiEur: 0.15,
      cloudEur: 0.2,
      platform: { eur: 12.5, days: 31, daysInMonth: 31 },
      totalEur: 12.85,
      heldEur: 0.09,
      // €50 − (€12.85 + €0.09 in progress).
      remainingEur: 37.06,
    });
    expect(costCards(custom.costs!)).toMatchSnapshot();
  });

  it('each day: usage and amount per kind, then the day total', () => {
    const custom = report(true);
    const ninth = custom.days[8]!;
    expect(ninth.cloud).toEqual({ storageGib: 0.4, storageEur: 0.01, egressGib: 1.2, egressEur: 0.14, computeMinutes: 35, computeEur: 0.05 });
    expect(dayCostLines(ninth)).toMatchSnapshot();
    expect(dayTotalEur(ninth)).toBe(0.3);
    // A day without booked cloud costs (today, not booked yet) only has AI generation.
    expect(dayCostLines(custom.days[9]!)).toEqual({
      lines: [{ kind: 'ai', images: 1, inputTokens: 1_100, outputTokens: 159, estimated: 0, eur: 0.05 }],
      totalEur: 0.05,
    });
    expect(costBars(custom.days).slice(8)).toEqual([
      { key: '2026-12-09', values: { ai: 0.1, storage: 0.01, egress: 0.14, compute: 0.05 } },
      { key: '2026-12-10', values: { ai: 0.05, storage: 0, egress: 0, compute: 0 } },
    ]);
  });

  it('a month without cloud costs or platform fee: zeros, no day lines for cloud', () => {
    const quiet = buildUsageReport({
      month: '2026-12',
      now,
      items: [],
      charges: new Map(),
      models,
      customPlan: true,
      firstMonth: null,
      costs: { cloud: [], platform: null, monthlyCapEur: null, heldMicros: 0 },
    });
    expect(quiet.costs).toEqual({
      aiEur: 0,
      storageEur: 0,
      egressEur: 0,
      computeEur: 0,
      cloudEur: 0,
      platform: null,
      totalEur: 0,
      heldEur: 0,
      monthlyCapEur: null,
      remainingEur: null,
    });
    expect(costCards(quiet.costs!).map((c) => [c.key, c.eur])).toEqual([
      ['ai', 0],
      ['cloud', 0],
      ['platform', null],
      ['total', 0],
    ]);
    expect(quiet.days.every((d) => d.cloud === undefined && dayCostLines(d).lines.length === 0)).toBe(true);
  });

  it('a past month shows the cap but no "left" amount', () => {
    expect(report(true, '2026-11').costs).toMatchObject({ monthlyCapEur: 50, remainingEur: null });
  });
});
