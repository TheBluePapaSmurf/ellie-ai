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
  /** Real token cost × the charge's rate × 1.05, € excl. VAT. */
  fairEur: number;
  /** charged − fair (negative = charged less than tokens + 5%). */
  differenceEur: number;
  /** Images without token counts, priced at the model's typical call. */
  estimatedImages: number;
}

export interface OverchargeReportDto {
  since: string;
  rows: OverchargeRowDto[];
}

export const ADMIN_OVERCHARGE_API = '/api/admin/users/overcharge';
