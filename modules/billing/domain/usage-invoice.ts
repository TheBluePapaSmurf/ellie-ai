/** Rules for custom-plan usage invoices (pure). */

/** Stripe can't charge less than €0.50: smaller amounts carry over to the next month. */
export const MIN_USAGE_INVOICE_CENTS = 50;

export interface UsageLineInput {
  modelKey: string;
  images: number;
  totalMicros: number;
  /** Cloud lines (custom plans): kind and number of booked days. */
  cloud?: { kind: 'storage' | 'egress' | 'compute'; days: number };
  /** Platform fee lines (custom plans): the month ("2026-12") it's for. */
  platform?: { month: string };
}

const CLOUD_LINE: Record<'storage' | 'egress' | 'compute', string> = {
  storage: 'Cloud storage',
  egress: 'Downloads (data transfer)',
  compute: 'Compute time',
};

export interface UsageInvoiceLine {
  description: string;
  amountCents: number;
}

/**
 * One line per model, one per cloud cost kind and one per platform fee month, rounded to cents per line (the invoice total is
 * the sum of the lines).
 */
export function usageInvoiceLines(lines: readonly UsageLineInput[], displayName: (modelKey: string) => string): UsageInvoiceLine[] {
  return lines
    .filter((line) => (line.cloud || line.platform ? line.totalMicros > 0 : line.images > 0))
    .map((line) => ({
      description: line.platform
        ? `Platform fee · ${usagePeriodLabel(new Date(Date.UTC(Number(line.platform.month.slice(0, 4)), Number(line.platform.month.slice(5, 7)), 1)))}`
        : line.cloud
        ? `${CLOUD_LINE[line.cloud.kind]} · ${line.cloud.days} ${line.cloud.days === 1 ? 'day' : 'days'} (at cost)`
        : `${line.images} ${line.images === 1 ? 'image' : 'images'} · ${displayName(line.modelKey)} (at cost)`,
      amountCents: Math.round(line.totalMicros / 10_000),
    }));
}

export const invoiceTotalCents = (lines: readonly UsageInvoiceLine[]): number => lines.reduce((sum, line) => sum + line.amountCents, 0);

/** "December 2026" for the month that ENDS at `periodEnd` (a UTC month start). */
export function usagePeriodLabel(periodEnd: Date): string {
  const last = new Date(periodEnd.getTime() - 1);
  return last.toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}
