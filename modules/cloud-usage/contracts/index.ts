import { z } from 'zod';

/**
 * Public contract of the cloud-usage module.
 *
 * Every user's cloud usage per UTC day: storage held (byte-days), bytes downloaded through signed
 * URLs (egress) and the time the API and the worker spent on their requests and jobs. Measured
 * for everyone (the admin sees who causes what); only custom-plan customers pay it (later phases).
 * Only numbers are stored, never content.
 */

/** Which service did the work. */
export type CloudService = 'api' | 'worker';

/** vCPUs and memory of a Cloud Run service (infra/gcp/deploy.sh). Compute time × these = vCPU- and GiB-seconds. */
export interface ServiceSize {
  vcpu: number;
  memoryGib: number;
}

export const SERVICE_SIZES: Record<CloudService, ServiceSize> = {
  api: { vcpu: 1, memoryGib: 1 },
  worker: { vcpu: 1, memoryGib: 2 },
};

/** Compute time → vCPU-seconds and GiB-seconds at each service's size. */
export function resourceSeconds(apiMs: number, workerMs: number): { vcpuSeconds: number; gibSeconds: number } {
  return {
    vcpuSeconds: (apiMs * SERVICE_SIZES.api.vcpu + workerMs * SERVICE_SIZES.worker.vcpu) / 1000,
    gibSeconds: (apiMs * SERVICE_SIZES.api.memoryGib + workerMs * SERVICE_SIZES.worker.memoryGib) / 1000,
  };
}

/** Records compute time for a user (buffered; never blocks or fails the request or job). */
export interface CloudMeter {
  addCompute(service: CloudService, userId: string, ms: number): void;
}

export const CLOUD_METER = Symbol('CLOUD_METER');

/** One user's usage on one UTC day, as stored. */
export interface CloudUsageRow {
  userId: string;
  /** UTC date, "2026-12-09". */
  day: string;
  /** Bytes held at the day's snapshot (= byte-days for that day); null = not counted yet. */
  storageBytes: number | null;
  /** Bytes sent through signed URLs; null = not measured (no usage logs). */
  egressBytes: number | null;
  apiMs: number;
  workerMs: number;
}

/** Read port for the admin console and the daily cloud-cost booking. */
export interface CloudUsageStats {
  byUserDay(since: Date): Promise<CloudUsageRow[]>;
  /**
   * These users' usage on one UTC day. A day without a storage count takes the user's latest
   * earlier count (objects don't vanish because the count didn't run); users without any row are left out.
   */
  forDay(day: string, userIds: readonly string[]): Promise<CloudUsageRow[]>;
}

export const CLOUD_USAGE_STATS = Symbol('CLOUD_USAGE_STATS');

export const GIB = 1024 ** 3;

// ---- Unit prices (admin-editable; USD, list prices for europe-west4) ----

/** USD list prices per unit. Only custom-plan customers are charged with them. */
export interface CloudPrices {
  /** Cloud Storage Standard, regional, per GiB-month. */
  storageUsdPerGibMonth: number;
  /** Data transfer to the internet (signed-URL downloads), per GiB. */
  egressUsdPerGib: number;
  /** API: Cloud Run request-based billing (CPU only during requests), active time. */
  apiUsdPerVcpuSecond: number;
  apiUsdPerGibSecond: number;
  /** Worker: Cloud Run instance-based billing (CPU always allocated). */
  workerUsdPerVcpuSecond: number;
  workerUsdPerGibSecond: number;
}

/**
 * Google Cloud list prices for europe-west4 (Tier 1 for Cloud Run), read 2026-12-09:
 * - storage $0.000027397 / GiB-hour ≈ $0.020 / GiB-month, egress $0.12 / GiB (0–10 TiB, worldwide
 *   excl. Asia & Australia): https://cloud.google.com/storage/pricing
 * - Cloud Run request-based $0.000024 / vCPU-s, $0.0000025 / GiB-s; instance-based $0.000018 /
 *   vCPU-s, $0.000002 / GiB-s: https://cloud.google.com/run/pricing
 * Free tiers aren't passed on (they apply per billing account, not per customer).
 */
export const DEFAULT_CLOUD_PRICES: CloudPrices = {
  storageUsdPerGibMonth: 0.02,
  egressUsdPerGib: 0.12,
  apiUsdPerVcpuSecond: 0.000024,
  apiUsdPerGibSecond: 0.0000025,
  workerUsdPerVcpuSecond: 0.000018,
  workerUsdPerGibSecond: 0.000002,
};

export const CLOUD_PRICE_SOURCES = ['https://cloud.google.com/storage/pricing', 'https://cloud.google.com/run/pricing'] as const;

const price = z.number().min(0).max(10);
export const CloudPricesInput = z.object({
  storageUsdPerGibMonth: price,
  egressUsdPerGib: price,
  apiUsdPerVcpuSecond: price,
  apiUsdPerGibSecond: price,
  workerUsdPerVcpuSecond: price,
  workerUsdPerGibSecond: price,
});
export type CloudPricesInput = z.infer<typeof CloudPricesInput>;

export interface CloudPricesDto extends CloudPrices {
  /** Null = never edited (the defaults above). */
  updatedAt: string | null;
}

export const ADMIN_CLOUD_PRICES_API = '/api/admin/cloud-prices';

/** Current unit prices (one row; defaults when never edited). */
export interface CloudPriceSource {
  current(): Promise<CloudPrices>;
}

export const CLOUD_PRICES = Symbol('CLOUD_PRICES');

/** What everyone's measured cloud usage costs us per UTC day, at the current unit prices (admin margin). */
export interface CloudCostStats {
  costByUserDay(since: Date): Promise<{ userId: string; day: string; costMicroEur: number }[]>;
  /** Every user's usage in one UTC month ("2026-12") and what it costs at the current unit prices, per kind (admin check). */
  monthByUser(month: string): Promise<CloudMonthUsage[]>;
}

/** One user's cloud usage in a month, priced at the current unit prices (euros). */
export interface CloudMonthUsage {
  userId: string;
  /** Sum of the counted days' storage (days without a count add nothing). */
  storageGibDays: number;
  egressGib: number;
  apiSeconds: number;
  workerSeconds: number;
  storageEur: number;
  egressEur: number;
  apiEur: number;
  workerEur: number;
}

export const CLOUD_COST_STATS = Symbol('CLOUD_COST_STATS');

/** What one user's cloud usage on one day costs, per kind, in USD. */
export interface CloudCostUsd {
  storage: number;
  egress: number;
  /** API + worker. */
  compute: number;
}

/**
 * Prices a day of usage: storage held that day = GiB × monthly price / days in that month;
 * egress not measured (null) costs nothing; compute = vCPU- and GiB-seconds at each service's rates.
 */
export function cloudCostUsd(usage: Pick<CloudUsageRow, 'day' | 'storageBytes' | 'egressBytes' | 'apiMs' | 'workerMs'>, prices: CloudPrices): CloudCostUsd {
  const [y, m] = usage.day.split('-').map(Number) as [number, number];
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const api = usage.apiMs / 1000;
  const worker = usage.workerMs / 1000;
  return {
    storage: ((usage.storageBytes ?? 0) / GIB) * (prices.storageUsdPerGibMonth / daysInMonth),
    egress: ((usage.egressBytes ?? 0) / GIB) * prices.egressUsdPerGib,
    compute:
      api * (SERVICE_SIZES.api.vcpu * prices.apiUsdPerVcpuSecond + SERVICE_SIZES.api.memoryGib * prices.apiUsdPerGibSecond) +
      worker * (SERVICE_SIZES.worker.vcpu * prices.workerUsdPerVcpuSecond + SERVICE_SIZES.worker.memoryGib * prices.workerUsdPerGibSecond),
  };
}

// ---- The real bill (Cloud Billing export in BigQuery) ----

/** Cost groups of the Google Cloud bill. */
export const CLOUD_BILL_GROUPS = ['database', 'redis', 'api', 'worker', 'web', 'storage', 'network', 'other'] as const;
export type CloudBillGroup = (typeof CLOUD_BILL_GROUPS)[number];

/**
 * Fixed costs (there whether or not anyone works): shared as the platform fee. The worker runs
 * always; the part of it that jobs used is charged as compute and taken off (see `fixedCostsEur`).
 * API and storage are variable: charged per use.
 */
export const FIXED_BILL_GROUPS: readonly CloudBillGroup[] = ['database', 'redis', 'worker', 'web', 'network', 'other'];

export interface CloudBillGroupDto {
  group: CloudBillGroup;
  costEur: number;
  services: string[];
}

/** Read port: the stored bill and the usage the platform fee is shared over. */
export interface CloudBillStats {
  /** Whether the billing export is configured (GCP_BILLING_EXPORT_TABLE). */
  exportConfigured(): boolean;
  /** The bill of a month per group; empty = not read (yet). */
  month(month: string): Promise<CloudBillGroupDto[]>;
  /** Users with any API or worker time in the month (the platform fee is shared over them). */
  activeUsers(month: string): Promise<number>;
  /** Worker job time of every user in the month, ms. */
  workerMs(month: string): Promise<number>;
}

export const CLOUD_BILL_STATS = Symbol('CLOUD_BILL_STATS');

/**
 * Last month's fixed costs to share as the platform fee: the fixed groups minus what worker jobs
 * used (already charged per use as compute), never below 0.
 */
export function fixedCostsEur(bill: readonly CloudBillGroupDto[], workerJobsEur: number): number {
  const fixed = bill.filter((g) => FIXED_BILL_GROUPS.includes(g.group)).reduce((sum, g) => sum + g.costEur, 0);
  return Math.max(0, fixed - workerJobsEur);
}

/** Worker job time priced at the unit prices, in euros. */
export function workerJobsEur(workerMs: number, prices: CloudPrices, fxRate: number): number {
  const seconds = workerMs / 1000;
  return seconds * (SERVICE_SIZES.worker.vcpu * prices.workerUsdPerVcpuSecond + SERVICE_SIZES.worker.memoryGib * prices.workerUsdPerGibSecond) * fxRate;
}
