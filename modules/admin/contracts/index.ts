import { z } from 'zod';
import type { DailyVolumeRow, ModelUsageRow } from '@ellie/mod-generation/contracts';
import type { SubscriptionCount, SubscriptionStatus } from '@ellie/mod-billing/contracts';
import type { DirectoryUserDto } from '@ellie/mod-auth/contracts';
import type { AdminCustomPlanDto } from '@ellie/mod-custom-plans/contracts';
import type { CloudBillGroup } from '@ellie/mod-cloud-usage/contracts';

/** Public contract of the admin console. */

export const OverviewQuery = z.object({ days: z.coerce.number().int().refine((d) => [7, 30, 90].includes(d)).default(7) });
export type OverviewQuery = z.infer<typeof OverviewQuery>;

export interface ModelOverviewRow extends ModelUsageRow {
  displayName: string;
  successRate: number | null;
  /** What this model's calls cost at the provider (from tokens; uncertain ones estimated). */
  costUsd: number | null;
}

export interface AdminOverviewDto {
  days: number;
  users: { total: number; new: number };
  images: { succeeded: number; failed: number; successRate: number | null; avgMs: number | null; p95Ms: number | null };
  /** Every AI call in the period (images, text, voice), from tokens. */
  providerCostUsd: number;
  uncertainAttempts: number;
  credits: { granted: number; captured: number; expired: number };
  subscriptions: SubscriptionCount[];
  mrr: { currency: string; cents: number }[];
  models: ModelOverviewRow[];
  daily: DailyVolumeRow[];
  errors: { code: string; count: number }[];
}

export const ADMIN_API = '/api/admin';

// ---- Users ----

export const AdminUsersQuery = z.object({
  q: z.string().trim().max(200).optional(),
  cursor: z.string().max(500).optional(),
});
export type AdminUsersQuery = z.infer<typeof AdminUsersQuery>;

export interface AdminUserDto extends DirectoryUserDto {
  /** Null = pays with credits. */
  customPlan: AdminCustomPlanDto | null;
  /** Credit subscription, if any (a custom-plan user keeps paying it until cancelled). */
  subscription: { planKey: string | null; status: SubscriptionStatus } | null;
}

export interface AdminUsersPageDto {
  items: AdminUserDto[];
  nextCursor: string | null;
}

export const ADMIN_USERS_API = '/api/admin/users';

// ---- Custom plans: overcharged since the margin was dropped (read-only check) ----

/** Charges from this day on are compared (user decision 2026-12-09). */
export const OVERCHARGE_SINCE = '2026-12-08';

export interface OverchargeRowDto {
  userId: string;
  name: string | null;
  email: string | null;
  images: number;
  /** What was charged, € excl. VAT. */
  chargedEur: number;
  /** Real token cost × the charge's rate (× 1.05 for charges from before real cloud costs), € excl. VAT. */
  fairEur: number;
  /** charged − fair (negative = charged less than its tokens). */
  differenceEur: number;
  /** Images without token counts, priced at the model's typical call. */
  estimatedImages: number;
}

export interface OverchargeReportDto {
  since: string;
  rows: OverchargeRowDto[];
}

export const ADMIN_OVERCHARGE_API = '/api/admin/users/overcharge';

// ---- Margin per customer per day (real AI cost vs what was paid) ----

/**
 * How a day was paid: `custom` = usage + cloud charges (at cost by design, never flagged), `credits` =
 * credits of a paid plan, `free` = credits that brought in nothing (starter, no paid plan),
 * `none` = no images paid that day (e.g. only free text calls).
 */
export type MarginBasis = 'custom' | 'credits' | 'free' | 'none';

export interface MarginRowDto {
  userId: string;
  name: string | null;
  email: string | null;
  /** UTC date, "2026-12-09". */
  day: string;
  /** Real AI cost (every call: images, text, voice) + measured cloud cost, €. */
  costEur: number;
  /** What came in for that day's use, € excl. VAT and Stripe fees. */
  paidEur: number;
  credits: number;
  /** 1 − cost / paid; null when nothing was paid. */
  margin: number | null;
  basis: MarginBasis;
  /** Below the 30% minimum (custom plans excepted: they pay cost). */
  low: boolean;
  calls: number;
  estimatedCalls: number;
}

export interface MarginReportDto {
  days: number;
  rows: MarginRowDto[];
  totals: { costEur: number; paidEur: number; margin: number | null };
}

export const ADMIN_MARGIN_API = '/api/admin/margin';

// ---- Cloud usage per user per day (measured for everyone; read-only) ----

export interface CloudUsageRowDto {
  userId: string;
  name: string | null;
  email: string | null;
  /** UTC date, "2026-12-09". */
  day: string;
  /** GB held that day (= GB-days); null = not counted yet. */
  storageGb: number | null;
  /** GB downloaded through signed URLs; null = not measured (no usage logs). */
  egressGb: number | null;
  apiSeconds: number;
  workerSeconds: number;
  vcpuSeconds: number;
  gibSeconds: number;
}

export interface CloudUsageReportDto {
  days: number;
  rows: CloudUsageRowDto[];
  /** False when no day in the period has egress: usage logs aren't set up (or not read yet). */
  egressMeasured: boolean;
}

export const ADMIN_CLOUD_USAGE_API = '/api/admin/cloud-usage';

// ---- Cloud check: calculated cloud costs against the real bill, per month (read-only) ----

/** Above this difference between calculated and billed, the unit prices need adjusting. */
export const CLOUD_CHECK_TOLERANCE = 0.2;

export const CloudCheckQuery = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) });
export type CloudCheckQuery = z.infer<typeof CloudCheckQuery>;

/** How a bill group is compared: `variable` = charged per use (alert on a difference), `worker` = jobs only (rest is fixed), `fixed` = platform fee. */
export type CloudCheckKind = 'variable' | 'worker' | 'fixed';

export interface CloudCheckServiceDto {
  group: CloudBillGroup;
  kind: CloudCheckKind;
  /** Google's bill for the group; null = not on the bill (yet). */
  billEur: number | null;
  /** From our measured usage at the current unit prices; null for fixed groups. */
  calculatedEur: number | null;
  /** (calculated − bill) / bill; null when either side is missing or the bill is 0. */
  difference: number | null;
  /** Only for variable groups of a settled month: our prices are too high / too low. */
  alert: 'too-high' | 'too-low' | null;
  services: string[];
}

export type CloudUserGroup = 'free' | 'subscription' | 'custom';

export interface CloudCheckUsage {
  users: number;
  storageGibDays: number;
  egressGib: number;
  computeMinutes: number;
  calculatedEur: number;
}

export interface CloudCheckGroupDto extends CloudCheckUsage {
  group: CloudUserGroup;
}

export interface CloudCheckCustomerDto extends Omit<CloudCheckUsage, 'users'> {
  userId: string;
  name: string | null;
  email: string | null;
  /** Cloud charges booked for the month (final, at the prices of their day). */
  chargedCloudEur: number;
  platformEur: number;
}

export interface CloudCheckDto {
  month: string;
  /** The month has ended and the bill's late corrections (first 5 days after) are in. */
  settled: boolean;
  /** `no-export`: GCP_BILLING_EXPORT_TABLE isn't set; `no-bill`: nothing read for this month (yet). */
  notice: 'no-export' | 'no-bill' | null;
  services: CloudCheckServiceDto[];
  totals: { billEur: number; calculatedEur: number };
  groups: CloudCheckGroupDto[];
  customers: CloudCheckCustomerDto[];
}

export const ADMIN_CLOUD_CHECK_API = '/api/admin/cloud-check';
