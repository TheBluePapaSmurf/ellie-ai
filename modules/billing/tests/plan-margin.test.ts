import { describe, expect, it } from 'vitest';
import { MIN_PLAN_MARGIN, planMargin, planNetEur } from '../contracts';

describe('plan margin at a credit value', () => {
  it('takes VAT and Stripe off the price', () => {
    expect(planNetEur(1900)).toBeCloseTo(15.03, 2);
    expect(planNetEur(12900)).toBeCloseTo(103.52, 2);
  });

  it('keeps every plan at ≥ 30% at the chosen €0.0043', () => {
    expect(planMargin(1900, 1900, 0.0043)).toBeCloseTo(0.429, 3);
    expect(planMargin(4900, 5500, 0.0043)).toBeCloseTo(0.366, 3);
    expect(planMargin(12900, 16000, 0.0043)).toBeCloseTo(0.302, 3);
    expect(planMargin(12900, 16000, 0.0043)).toBeGreaterThanOrEqual(MIN_PLAN_MARGIN);
  });
});
