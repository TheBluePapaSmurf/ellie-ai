import { z } from 'zod';
import type { DailyVolumeRow, ModelUsageRow } from '@ellie/mod-generation/contracts';
import type { SubscriptionCount } from '@ellie/mod-billing/contracts';

/** Public contract of the admin console. */

export const OverviewQuery = z.object({ days: z.coerce.number().int().refine((d) => [7, 30, 90].includes(d)).default(7) });
export type OverviewQuery = z.infer<typeof OverviewQuery>;

export interface ModelOverviewRow extends ModelUsageRow {
  displayName: string;
  successRate: number | null;
  costPerImageUsd: number | null;
  /** Succeeded + uncertain attempts × cost per image (uncertain ones may have been billed). */
  estimatedCostUsd: number | null;
}

export interface AdminOverviewDto {
  days: number;
  users: { total: number; new: number };
  images: { succeeded: number; failed: number; successRate: number | null; avgMs: number | null; p95Ms: number | null };
  estimatedProviderCostUsd: number | null;
  uncertainAttempts: number;
  credits: { granted: number; captured: number; expired: number };
  subscriptions: SubscriptionCount[];
  mrr: { currency: string; cents: number }[];
  models: ModelOverviewRow[];
  daily: DailyVolumeRow[];
  errors: { code: string; count: number }[];
}

export const ADMIN_API = '/api/admin';
