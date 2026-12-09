import { z } from 'zod';
import type { DailyVolumeRow, ModelUsageRow } from '@ellie/mod-generation/contracts';
import type { SubscriptionCount, SubscriptionStatus } from '@ellie/mod-billing/contracts';
import type { DirectoryUserDto } from '@ellie/mod-auth/contracts';
import type { AdminCustomPlanDto } from '@ellie/mod-custom-plans/contracts';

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
