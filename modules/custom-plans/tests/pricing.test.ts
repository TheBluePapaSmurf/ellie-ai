import { describe, expect, it } from 'vitest';
import { microsToEur, monthStartUtc, usagePriceMicros } from '../contracts';
import { eurToCents, settledPriceMicros, withinCap } from '../domain/cap';
import { linesTotalMicros, mergeLines } from '../domain/usage';

describe('usage pricing', () => {
  it('is the token cost in euros, nothing more (no margin, no hosting surcharge: cloud costs are booked per day)', () => {
    // GPT Image 2.5 Flare: $0.05 × 0.90 = €0.045
    expect(usagePriceMicros(0.05, { fxRate: 0.9 })).toBe(45_000);
    expect(microsToEur(45_000)).toBeCloseTo(0.045, 6);
    // Re-checking a charge from before real cloud costs: + its 5%.
    expect(usagePriceMicros(0.05, { fxRate: 0.9, overheadBps: 500 })).toBe(47_250);
  });

  it('batch = half the provider cost, so half the price', () => {
    expect(usagePriceMicros(0.175 / 2, { fxRate: 0.9 }) * 2).toBeCloseTo(usagePriceMicros(0.175, { fxRate: 0.9 }), -1);
  });

  it('months are UTC calendar months', () => {
    expect(monthStartUtc(new Date('2026-12-31T23:59:59Z')).toISOString()).toBe('2026-12-01T00:00:00.000Z');
    expect(monthStartUtc(new Date('2027-01-01T00:00:00Z')).toISOString()).toBe('2027-01-01T00:00:00.000Z');
  });
});

describe('monthly cap', () => {
  it('allows spending up to the cap exactly, not beyond; no cap = no limit', () => {
    expect(withinCap(1000, 9_000_000, 1_000_000)).toBe(true); // €9 + €1 of a €10 cap
    expect(withinCap(1000, 9_000_000, 1_000_001)).toBe(false);
    expect(withinCap(null, 1e12, 1e9)).toBe(true);
    expect(eurToCents(12.345)).toBe(1235);
  });
});

describe('usage lines', () => {
  it('sums per model, most expensive first', () => {
    const lines = mergeLines([
      { modelKey: 'flare', images: 2, totalMicros: 94_500 },
      { modelKey: 'flash', images: 1, totalMicros: 85_050 },
      { modelKey: 'flare', images: 1, totalMicros: 47_250 },
    ]);
    expect(lines).toEqual([
      { modelKey: 'flare', images: 3, totalMicros: 141_750 },
      { modelKey: 'flash', images: 1, totalMicros: 85_050 },
    ]);
    expect(linesTotalMicros(lines)).toBe(226_800);
  });
});

describe('settling a hold', () => {
  it('bills the real price when lower or equal, never more than the hold', () => {
    expect(settledPriceMicros(50_000, 30_000)).toBe(30_000); // lower: the difference goes back
    expect(settledPriceMicros(50_000, 50_000)).toBe(50_000);
    expect(settledPriceMicros(50_000, 80_000)).toBe(50_000); // higher: capped at the hold (logged)
    expect(settledPriceMicros(50_000, -1)).toBe(0);
  });
});
