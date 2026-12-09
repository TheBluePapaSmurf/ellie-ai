import { describe, expect, it } from 'vitest';
import { MIN_USAGE_INVOICE_CENTS, invoiceTotalCents, usageInvoiceLines, usagePeriodLabel } from '../domain/usage-invoice';

describe('usage invoice lines', () => {
  const name = (key: string) => ({ flare: 'GPT Image 2.5 Flare', flash: 'GPT Image 2' })[key] ?? key;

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
      { description: '3 images · GPT Image 2 (at cost)', amountCents: 26 },
    ]);
    expect(invoiceTotalCents(lines)).toBe(499);
  });

  it('custom plans: one line per cloud cost kind with its days; empty kinds are left out', () => {
    const lines = usageInvoiceLines(
      [
        { modelKey: 'flare', images: 2, totalMicros: 90_000 },
        { modelKey: 'cloud:storage', images: 0, totalMicros: 558_000, cloud: { kind: 'storage', days: 31 } },
        { modelKey: 'cloud:egress', images: 0, totalMicros: 0, cloud: { kind: 'egress', days: 31 } },
        { modelKey: 'cloud:compute', images: 0, totalMicros: 12_345, cloud: { kind: 'compute', days: 1 } },
      ],
      name,
    );
    expect(lines).toEqual([
      { description: '2 images · GPT Image 2.5 Flare (at cost)', amountCents: 9 },
      { description: 'Cloud storage · 31 days (at cost)', amountCents: 56 },
      { description: 'Compute time · 1 day (at cost)', amountCents: 1 },
    ]);
  });

  it('custom plans: one platform fee line per month', () => {
    expect(
      usageInvoiceLines(
        [
          { modelKey: 'platform:2026-12', images: 0, totalMicros: 7_500_000, platform: { month: '2026-12' } },
          { modelKey: 'platform:2027-01', images: 0, totalMicros: 0, platform: { month: '2027-01' } },
        ],
        name,
      ),
    ).toEqual([{ description: 'Platform fee · December 2026', amountCents: 750 }]);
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
