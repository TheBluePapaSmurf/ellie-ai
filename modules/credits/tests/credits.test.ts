import { describe, expect, it } from 'vitest';
import { DEFAULT_CREDIT_VALUE_EUR, creditsForCost, roundCredits } from '../contracts';

const RATES = { fxRate: 0.9, creditValueEur: DEFAULT_CREDIT_VALUE_EUR };

describe('credits from token costs', () => {
  it('converts USD → EUR → credits at the credit value, rounded up to a tenth', () => {
    // A Flare 9:16 image of ~$0.0194: €0.01746 / €0.0043 = 4.06 → 4.1 credits.
    expect(creditsForCost(0.0194, RATES)).toBe(4.1);
    // A Daily Drop 3:4 image of ~$0.041: €0.0369 / €0.0043 = 8.58 → 8.6 credits.
    expect(creditsForCost(0.041, RATES)).toBe(8.6);
    // Exactly on a tenth stays there (no extra tenth from floating point).
    expect(creditsForCost(0.081, { fxRate: 0.9, creditValueEur: 0.0729 })).toBe(1);
    expect(creditsForCost(0.0972 / 0.9, { fxRate: 0.9, creditValueEur: 0.081 })).toBe(1.2);
  });

  it('charges at least a tenth for anything that cost something, nothing for nothing', () => {
    expect(creditsForCost(0.00001, RATES)).toBe(0.1);
    expect(creditsForCost(0, RATES)).toBe(0);
    expect(creditsForCost(-1, RATES)).toBe(0);
  });

  it('follows the admin’s credit value', () => {
    expect(creditsForCost(0.041, { ...RATES, creditValueEur: 0.004 })).toBe(9.3);
    expect(creditsForCost(0.041, { ...RATES, creditValueEur: 0.0022 })).toBe(16.8);
  });

  it('rounds floating point sums to tenths', () => {
    expect(roundCredits(4.6 + 4.6 + 4.6)).toBe(13.8);
    expect(roundCredits(0.1 + 0.2)).toBe(0.3);
  });
});
