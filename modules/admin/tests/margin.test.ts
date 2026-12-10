import { describe, expect, it } from 'vitest';
import { buildMarginRows } from '../domain/margin';

const cost = (userId: string, day: string, costMicroEur: number, estimatedCalls = 0) => ({ userId, day, calls: 2, estimatedCalls, costMicroEur });

describe('margin per customer per day', () => {
  it('credits of a paid plan: AI + measured cloud cost against credits × net € per credit', () => {
    // €0.10 AI + €0.005 cloud = €0.105; 40 credits × €0.005 = €0.20 → margin 47.5%.
    const [row] = buildMarginRows({
      costs: [cost('u1', '2026-12-09', 100_000)],
      cloud: [{ userId: 'u1', day: '2026-12-09', costMicroEur: 5_000 }],
      credits: [{ userId: 'u1', day: '2026-12-09', credits: 40 }],
      charges: [],
      eurPerCredit: new Map([['u1', 0.005]]),
      customPlan: new Set(),
    });
    expect(row).toEqual({ userId: 'u1', day: '2026-12-09', costEur: 0.105, paidEur: 0.2, credits: 40, margin: 0.475, basis: 'credits', low: false, calls: 2, estimatedCalls: 0 });
  });

  it('flags a day below 30%, free credits and paid-for-nothing days; never a custom plan', () => {
    const rows = buildMarginRows({
      costs: [cost('thin', '2026-12-09', 105_000), cost('free', '2026-12-09', 50_000), cost('text', '2026-12-08', 2_000), cost('custom', '2026-12-09', 100_000), cost('custom', '2026-12-08', 1_000)],
      // Cloud only (storage of someone who made nothing that day) still shows as a cost.
      cloud: [{ userId: 'custom', day: '2026-12-09', costMicroEur: 5_000 }, { userId: 'idle', day: '2026-12-07', costMicroEur: 300 }, { userId: 'zero', day: '2026-12-07', costMicroEur: 0 }],
      credits: [
        { userId: 'thin', day: '2026-12-09', credits: 20 },
        { userId: 'free', day: '2026-12-09', credits: 12 },
      ],
      charges: [{ userId: 'custom', day: '2026-12-09', priceMicros: 105_000 }],
      eurPerCredit: new Map([['thin', 0.0065]]),
      customPlan: new Set(['custom']),
    });
    const by = (userId: string, day = '2026-12-09') => rows.find((r) => r.userId === userId && r.day === day)!;
    expect(by('thin')).toMatchObject({ paidEur: 0.13, basis: 'credits', low: true }); // 1 − 0.105 / 0.13 ≈ 19%
    expect(by('thin').margin).toBeCloseTo(0.1923, 4);
    expect(by('free')).toMatchObject({ paidEur: 0, margin: null, basis: 'free', low: true });
    expect(by('text', '2026-12-08')).toMatchObject({ paidEur: 0, basis: 'none', low: true });
    expect(by('custom')).toMatchObject({ paidEur: 0.105, basis: 'custom', low: false });
    expect(by('custom').margin).toBeCloseTo(0, 4);
    expect(by('custom', '2026-12-08')).toMatchObject({ basis: 'custom', low: false }); // text only, still at cost
    // Newest day first, then the most expensive.
    expect(by('idle', '2026-12-07')).toMatchObject({ costEur: 0.0003, basis: 'none', low: true });
    expect(rows.map((r) => `${r.day} ${r.userId}`)).toEqual(['2026-12-09 thin', '2026-12-09 custom', '2026-12-09 free', '2026-12-08 text', '2026-12-08 custom', '2026-12-07 idle']);
  });

  it('credits spent without AI cost recorded that day still show (cost 0, full margin)', () => {
    const [row] = buildMarginRows({ costs: [], cloud: [], credits: [{ userId: 'u', day: '2026-12-07', credits: 4.1 }], charges: [], eurPerCredit: new Map([['u', 0.01]]), customPlan: new Set() });
    expect(row).toMatchObject({ costEur: 0, paidEur: 0.041, margin: 1, low: false });
  });
});
