import type { UserDayCost } from '@ellie/mod-ai-usage/contracts';
import { MIN_PLAN_MARGIN } from '@ellie/mod-billing/contracts';
import type { MarginBasis } from '../contracts';

export interface MarginInput {
  costs: readonly UserDayCost[];
  /** Measured cloud cost per user per day (storage, downloads, compute) at the current unit prices. */
  cloud: readonly { userId: string; day: string; costMicroEur: number }[];
  credits: readonly { userId: string; day: string; credits: number }[];
  charges: readonly { userId: string; day: string; priceMicros: number }[];
  /** Net € one credit brought in, per user with a paid plan. */
  eurPerCredit: ReadonlyMap<string, number>;
  /** Users on a custom plan now (their text-only days still count as at cost). */
  customPlan: ReadonlySet<string>;
}

export interface MarginRow {
  userId: string;
  day: string;
  costEur: number;
  paidEur: number;
  credits: number;
  margin: number | null;
  basis: MarginBasis;
  low: boolean;
  calls: number;
  estimatedCalls: number;
}

const round = (value: number, places: number) => Math.round(value * 10 ** places) / 10 ** places;

export const marginOf = (costEur: number, paidEur: number): number | null => (paidEur > 0 ? 1 - costEur / paidEur : null);

/**
 * Per customer per UTC day: real AI cost + measured cloud cost against what that day's use brought
 * in. Credits are valued at what a credit of the customer's paid plan nets (VAT and Stripe fees off);
 * custom plans at their image and cloud charges. Flags days below the 30% minimum, except custom
 * plans, which pay cost by design. Pure; newest day first, then the most expensive.
 */
export function buildMarginRows(input: MarginInput): MarginRow[] {
  const key = (userId: string, day: string) => `${userId} ${day}`;
  const rows = new Map<string, MarginRow & { chargedEur: number }>();
  const row = (userId: string, day: string) => {
    let r = rows.get(key(userId, day));
    if (!r) {
      r = { userId, day, costEur: 0, paidEur: 0, credits: 0, chargedEur: 0, margin: null, basis: 'none', low: false, calls: 0, estimatedCalls: 0 };
      rows.set(key(userId, day), r);
    }
    return r;
  };
  for (const c of input.costs) {
    const r = row(c.userId, c.day);
    r.costEur += c.costMicroEur / 1_000_000;
    r.calls += c.calls;
    r.estimatedCalls += c.estimatedCalls;
  }
  for (const c of input.cloud) if (c.costMicroEur > 0) row(c.userId, c.day).costEur += c.costMicroEur / 1_000_000;
  for (const c of input.credits) row(c.userId, c.day).credits += c.credits;
  for (const c of input.charges) row(c.userId, c.day).chargedEur += c.priceMicros / 1_000_000;

  return [...rows.values()]
    .map(({ chargedEur, ...r }) => {
      const perCredit = input.eurPerCredit.get(r.userId);
      const paidEur = chargedEur + (perCredit ? r.credits * perCredit : 0);
      const basis: MarginBasis =
        chargedEur > 0 || input.customPlan.has(r.userId) ? 'custom' : r.credits > 0 ? (perCredit ? 'credits' : 'free') : 'none';
      const margin = marginOf(r.costEur, paidEur);
      const low = basis !== 'custom' && (margin === null ? r.costEur > 0 : margin < MIN_PLAN_MARGIN);
      return { ...r, costEur: round(r.costEur, 4), paidEur: round(paidEur, 4), credits: round(r.credits, 1), margin: margin === null ? null : round(margin, 4), basis, low };
    })
    .sort((a, b) => b.day.localeCompare(a.day) || b.costEur - a.costEur);
}
