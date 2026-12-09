/** Monthly cap rules (pure). Money in micro-euros; the cap is set in cents. */

export const CENT_MICROS = 10_000;

/** True when adding `addMicros` keeps this month's spending within the cap (no cap = always). */
export function withinCap(capCents: number | null, usedMicros: number, addMicros: number): boolean {
  if (capCents === null) return true;
  return usedMicros + addMicros <= capCents * CENT_MICROS;
}

export const bpsToPct = (bps: number): number => bps / 100;
export const pctToBps = (pct: number): number => Math.round(pct * 100);
export const eurToCents = (eur: number): number => Math.round(eur * 100);

/** What a captured charge costs: the real price, never more than the hold (the estimate shown up front). */
export function settledPriceMicros(heldMicros: number, actualMicros: number): number {
  return Math.min(heldMicros, Math.max(0, actualMicros));
}
