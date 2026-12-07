/** Rules for custom-plan usage invoices (pure). */

/** Stripe can't charge less than €0.50: smaller amounts carry over to the next month. */
export const MIN_USAGE_INVOICE_CENTS = 50;

export interface UsageLineInput {
  modelKey: string;
  images: number;
  totalMicros: number;
}

export interface UsageInvoiceLine {
  description: string;
  amountCents: number;
}

/** One line per model, rounded to cents per line (the invoice total is the sum of the lines). */
export function usageInvoiceLines(lines: readonly UsageLineInput[], displayName: (modelKey: string) => string): UsageInvoiceLine[] {
  return lines
    .filter((line) => line.images > 0)
    .map((line) => ({
      description: `${line.images} ${line.images === 1 ? 'image' : 'images'} · ${displayName(line.modelKey)} (at cost)`,
      amountCents: Math.round(line.totalMicros / 10_000),
    }));
}

export const invoiceTotalCents = (lines: readonly UsageInvoiceLine[]): number => lines.reduce((sum, line) => sum + line.amountCents, 0);

/** "December 2026" for the month that ENDS at `periodEnd` (a UTC month start). */
export function usagePeriodLabel(periodEnd: Date): string {
  const last = new Date(periodEnd.getTime() - 1);
  return last.toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}
