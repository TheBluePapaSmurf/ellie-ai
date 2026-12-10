import { describe, expect, it } from 'vitest';
import { DEFAULT_CLOUD_PRICES, GIB, cloudCostUsd } from '@ellie/mod-cloud-usage/contracts';
import { bookableDays, priceCloudDay } from '../domain/cloud';

const day = (
  overrides: Partial<{
    day: string;
    storageBytes: number | null;
    egressBytes: number | null;
    apiMs: number;
    workerMs: number;
  }> = {},
) => ({
  userId: 'u1',
  day: '2026-12-09',
  storageBytes: 0,
  egressBytes: 0,
  apiMs: 0,
  workerMs: 0,
  ...overrides,
});

describe('cloud costs per day (custom plans)', () => {
  it('storage: GiB held that day × the monthly price / days in that month', () => {
    // 31 GiB in December at $0.02 per GiB-month = $0.02 for the day.
    expect(cloudCostUsd(day({ storageBytes: 31 * GIB }), DEFAULT_CLOUD_PRICES).storage).toBeCloseTo(
      0.02,
      10,
    );
    // February 2027 has 28 days.
    expect(
      cloudCostUsd(day({ day: '2027-02-03', storageBytes: 28 * GIB }), DEFAULT_CLOUD_PRICES)
        .storage,
    ).toBeCloseTo(0.02, 10);
  });

  it('egress: GiB × $0.12; not measured (null) costs nothing', () => {
    expect(cloudCostUsd(day({ egressBytes: 2 * GIB }), DEFAULT_CLOUD_PRICES).egress).toBeCloseTo(
      0.24,
      10,
    );
    expect(
      cloudCostUsd(day({ egressBytes: null, storageBytes: null }), DEFAULT_CLOUD_PRICES),
    ).toEqual({ storage: 0, egress: 0, compute: 0 });
  });

  it('compute: API at request-based rates (1 vCPU, 1 GiB), worker at instance-based rates (1 vCPU, 2 GiB)', () => {
    // API 100 s: 100 × (0.000024 + 0.0000025) = $0.00265. Worker 1000 s: 1000 × (0.000018 + 2 × 0.000002) = $0.022.
    expect(cloudCostUsd(day({ apiMs: 100_000 }), DEFAULT_CLOUD_PRICES).compute).toBeCloseTo(
      0.00265,
      10,
    );
    expect(cloudCostUsd(day({ workerMs: 1_000_000 }), DEFAULT_CLOUD_PRICES).compute).toBeCloseTo(
      0.022,
      10,
    );
  });

  it('prices a day in micro-euros per kind, with the usage it was booked for', () => {
    const charge = priceCloudDay(
      day({ storageBytes: 31 * GIB, egressBytes: GIB, apiMs: 100_000, workerMs: 1_000_000 }),
      DEFAULT_CLOUD_PRICES,
      0.9,
    );
    expect(charge).toEqual({
      userId: 'u1',
      day: '2026-12-09',
      storageGibDays: 31,
      egressGib: 1,
      computeSeconds: 1_100,
      storageMicros: 18_000, // $0.02 × 0.9
      egressMicros: 108_000, // $0.12 × 0.9
      computeMicros: 22_185, // ($0.00265 + $0.022) × 0.9
      priceMicros: 148_185,
    });
  });

  it('a day is booked once it ended 3 hours ago, looking back 3 days', () => {
    expect(bookableDays(new Date('2026-12-10T02:59:00Z'))).toEqual(['2026-12-07', '2026-12-08']);
    expect(bookableDays(new Date('2026-12-10T03:00:00Z'))).toEqual([
      '2026-12-07',
      '2026-12-08',
      '2026-12-09',
    ]);
    expect(bookableDays(new Date('2027-01-01T05:00:00Z'))).toEqual([
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
    ]);
  });
});
