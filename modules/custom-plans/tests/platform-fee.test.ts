import { describe, expect, it } from 'vitest';
import { addMonths, daysInMonth, feeForMonth, rateFor, suggestedFeeEur, type FeeRateRow } from '../domain/platform-fee';

describe('platform fee rules', () => {
  const rates: FeeRateRow[] = [
    { scope: 'default', effectiveMonth: '2027-01', amountCents: 1000 },
    { scope: 'default', effectiveMonth: '2027-03', amountCents: 1500 },
    { scope: 'u1', effectiveMonth: '2027-02', amountCents: 400 },
    { scope: 'u1', effectiveMonth: '2027-04', amountCents: null },
  ];

  it('months', () => {
    expect(addMonths('2026-12', 1)).toBe('2027-01');
    expect(addMonths('2027-01', -1)).toBe('2026-12');
    expect(daysInMonth('2028-02')).toBe(29);
    expect(daysInMonth('2027-02')).toBe(28);
  });

  it('the newest rate that has started applies; nothing set = €0', () => {
    expect(rateFor(rates, 'u2', '2026-12')).toEqual({ cents: 0, custom: false });
    expect(rateFor(rates, 'u2', '2027-01')).toEqual({ cents: 1000, custom: false });
    expect(rateFor(rates, 'u2', '2027-02')).toEqual({ cents: 1000, custom: false });
    expect(rateFor(rates, 'u2', '2027-06')).toEqual({ cents: 1500, custom: false });
  });

  it("a customer's own rate goes first; a null row returns to the default", () => {
    expect(rateFor(rates, 'u1', '2027-01')).toEqual({ cents: 1000, custom: false });
    expect(rateFor(rates, 'u1', '2027-02')).toEqual({ cents: 400, custom: true });
    expect(rateFor(rates, 'u1', '2027-03')).toEqual({ cents: 400, custom: true });
    expect(rateFor(rates, 'u1', '2027-04')).toEqual({ cents: 1500, custom: false });
  });

  it('full month, or prorated from the day the plan started', () => {
    expect(feeForMonth(1000, '2027-01', new Date('2026-05-03T00:00:00Z'))).toEqual({ days: 31, daysInMonth: 31, priceMicros: 10_000_000 });
    expect(feeForMonth(1000, '2027-01', new Date('2027-01-01T08:00:00Z'))).toEqual({ days: 31, daysInMonth: 31, priceMicros: 10_000_000 });
    expect(feeForMonth(1000, '2027-01', new Date('2027-01-31T23:00:00Z'))).toEqual({ days: 1, daysInMonth: 31, priceMicros: 322_581 });
  });

  it('suggestion: fixed costs per active user, rounded up to a cent; none without users or costs', () => {
    expect(suggestedFeeEur(100, 3)).toBe(33.34);
    expect(suggestedFeeEur(100, 0)).toBeNull();
    expect(suggestedFeeEur(0, 10)).toBeNull();
  });
});
