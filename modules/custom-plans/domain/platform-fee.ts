/** Platform fee rules (pure). Months are UTC calendar months written "2026-12". */

export const monthOf = (at: Date): string => at.toISOString().slice(0, 7);

export function addMonths(month: string, count: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1 + count, 1)).toISOString().slice(0, 7);
}

export function daysInMonth(month: string): number {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** First moment of the month, UTC. */
export const monthStart = (month: string): Date => new Date(`${month}-01T00:00:00Z`);

export const DEFAULT_SCOPE = 'default';

export interface FeeRateRow {
  scope: string;
  effectiveMonth: string;
  amountCents: number | null;
}

/** The newest row of a scope that applies in `month` (undefined = none yet). */
function latest(rates: readonly FeeRateRow[], scope: string, month: string): FeeRateRow | undefined {
  return rates
    .filter((r) => r.scope === scope && r.effectiveMonth <= month)
    .sort((a, b) => b.effectiveMonth.localeCompare(a.effectiveMonth))[0];
}

/**
 * The rate in cents for a customer in a month: the customer's own rate when set (a null row = back
 * to the default), else the default; €0 when nothing was ever set.
 */
export function rateFor(rates: readonly FeeRateRow[], userId: string, month: string): { cents: number; custom: boolean } {
  const own = latest(rates, userId, month);
  if (own && own.amountCents !== null) return { cents: own.amountCents, custom: true };
  return { cents: latest(rates, DEFAULT_SCOPE, month)?.amountCents ?? 0, custom: false };
}

/**
 * What a customer pays for a month: the full rate, or the days from the plan's start (that day
 * included) when it started during the month.
 */
export function feeForMonth(rateCents: number, month: string, planStart: Date): { days: number; daysInMonth: number; priceMicros: number } {
  const total = daysInMonth(month);
  const days = monthOf(planStart) === month ? total - planStart.getUTCDate() + 1 : total;
  return { days, daysInMonth: total, priceMicros: Math.round((rateCents * 10_000 * days) / total) };
}

/** Suggested fee: last month's fixed costs shared by everyone who was active then. */
export function suggestedFeeEur(fixedEur: number, activeUsers: number): number | null {
  if (activeUsers <= 0 || !(fixedEur > 0)) return null;
  return Math.ceil((fixedEur / activeUsers) * 100) / 100;
}
