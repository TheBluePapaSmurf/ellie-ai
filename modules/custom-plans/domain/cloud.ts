import {
  GIB,
  cloudCostUsd,
  type CloudPrices,
  type CloudUsageRow,
} from '@ellie/mod-cloud-usage/contracts';

/** One user's booked cloud costs for one day (micro-euros excl. VAT) with the usage they price. */
export interface CloudDayCharge {
  userId: string;
  day: string;
  storageGibDays: number;
  egressGib: number;
  computeSeconds: number;
  storageMicros: number;
  egressMicros: number;
  computeMicros: number;
  priceMicros: number;
}

/** Prices one user-day of cloud usage in micro-euros at these USD unit prices and rate. Pure. */
export function priceCloudDay(
  usage: CloudUsageRow,
  prices: CloudPrices,
  fxRate: number,
): CloudDayCharge {
  const usd = cloudCostUsd(usage, prices);
  const micros = (v: number) => Math.round(v * fxRate * 1_000_000);
  const storageMicros = micros(usd.storage);
  const egressMicros = micros(usd.egress);
  const computeMicros = micros(usd.compute);
  return {
    userId: usage.userId,
    day: usage.day,
    storageGibDays: (usage.storageBytes ?? 0) / GIB,
    egressGib: (usage.egressBytes ?? 0) / GIB,
    computeSeconds: (usage.apiMs + usage.workerMs) / 1000,
    storageMicros,
    egressMicros,
    computeMicros,
    priceMicros: storageMicros + egressMicros + computeMicros,
  };
}

const DAY_MS = 86_400_000;
/** A day is booked this long after it ended, so the last hourly usage logs and compute flushes are in. */
export const BOOK_AFTER_MS = 3 * 3_600_000;
/** Days looked back on each run (a worker down for a day still books them later). */
export const BOOK_LOOKBACK_DAYS = 3;

/** The UTC days that may be booked at `now`: ended at least BOOK_AFTER_MS ago, newest last. */
export function bookableDays(now: Date): string[] {
  const days: string[] = [];
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  for (let back = BOOK_LOOKBACK_DAYS; back >= 1; back--) {
    const start = today - back * DAY_MS;
    if (start + DAY_MS + BOOK_AFTER_MS <= now.getTime())
      days.push(new Date(start).toISOString().slice(0, 10));
  }
  return days;
}
