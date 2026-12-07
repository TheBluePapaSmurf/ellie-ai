import { describe, expect, it } from 'vitest';
import { MIN_USAGE_INVOICE_CENTS, invoiceTotalCents, usageInvoiceLines, usagePeriodLabel } from '../domain/usage-invoice';

describe('usage invoice lines', () => {
  const name = (key: string) => ({ flare: 'GPT Image 2.5 Flare', flash: 'Gemini 3.1 Flash' })[key] ?? key;

  it('one line per model in cents, rounded per line; the total is the sum of the lines', () => {
    const lines = usageInvoiceLines(
      [
        { modelKey: 'flare', images: 100, totalMicros: 4_725_000 }, // 100 × €0.04725
        { modelKey: 'flash', images: 3, totalMicros: 255_150 },
        { modelKey: 'gone', images: 0, totalMicros: 0 },
      ],
      name,
    );
    expect(lines).toEqual([
      { description: '100 images · GPT Image 2.5 Flare (at cost)', amountCents: 473 },
      { description: '3 images · Gemini 3.1 Flash (at cost)', amountCents: 26 },
    ]);
    expect(invoiceTotalCents(lines)).toBe(499);
  });

  it('small amounts are below Stripe’s minimum and carry over', () => {
    const lines = usageInvoiceLines([{ modelKey: 'flare', images: 1, totalMicros: 47_250 }], name);
    expect(invoiceTotalCents(lines)).toBeLessThan(MIN_USAGE_INVOICE_CENTS);
    expect(lines[0]!.description).toBe('1 image · GPT Image 2.5 Flare (at cost)');
  });

  it('names the month that ends at the period end', () => {
    expect(usagePeriodLabel(new Date('2027-01-01T00:00:00Z'))).toBe('December 2026');
  });
});
