import { z } from 'zod';

/**
 * Public contract of the custom-plans module.
 *
 * A custom plan (assigned by an admin) replaces credits with pay-as-you-go at cost: every
 * generation item is recorded as a usage charge priced at the provider cost converted to euros,
 * plus 5% cloud overhead, plus an optional margin per customer. There's no balance limit, only an
 * optional monthly cap. Billing invoices the captured charges once a month through Stripe.
 */

/** Cloud cost on top of the provider cost (Cloud Run, storage, thumbnails, uncertain retries). */
export const CLOUD_OVERHEAD = 0.05;

export interface UsagePricing {
  /** Euros per US dollar (provider prices are in USD). */
  fxRate: number;
  /** Margin on top of cost in basis points (0 = at cost). */
  marginBps: number;
}

/** Price of one item in micro-euros (€ × 1e6), excl. VAT. Single source for API, worker and Studio. */
export function usagePriceMicros(providerCostUsd: number, pricing: UsagePricing): number {
  return Math.round(providerCostUsd * pricing.fxRate * (1 + CLOUD_OVERHEAD) * (1 + pricing.marginBps / 10_000) * 1_000_000);
}

export const microsToEur = (micros: number): number => micros / 1_000_000;

/** Start of the UTC calendar month of `at` (caps and invoices work per UTC month). */
export function monthStartUtc(at: Date): Date {
  return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1));
}

// ---- The user's own view (account page, Studio) ----

export interface UsageByModelDto {
  modelKey: string;
  displayName: string;
  images: number;
  eur: number;
}

export interface ModelPriceDto {
  modelKey: string;
  displayName: string;
  /** Price per image, excl. VAT. */
  directEur: number;
  batchEur: number;
}

export interface CustomPlanUsageDto {
  active: boolean;
  marginPct: number;
  monthlyCapEur: number | null;
  /** UTC month this summary covers, e.g. "2026-12". */
  month: string;
  /** Finished images this month (billed). */
  spentEur: number;
  /** Images still in progress (billed when they succeed, dropped when they fail). */
  heldEur: number;
  images: number;
  byModel: UsageByModelDto[];
  /** Per image, for every image model with a known cost price. */
  prices: ModelPriceDto[];
}

export const CUSTOM_PLAN_API = '/api/custom-plan';
export const CUSTOM_PLAN_QUERY_KEY = ['custom-plan', 'usage'] as const;

// ---- Admin ----

export const AssignCustomPlanInput = z.object({
  marginPct: z.number().min(0).max(100),
  /** Null = no monthly cap. */
  monthlyCapEur: z.number().positive().max(1_000_000).nullable(),
});
export type AssignCustomPlanInput = z.infer<typeof AssignCustomPlanInput>;

export interface AdminCustomPlanDto {
  userId: string;
  marginPct: number;
  monthlyCapEur: number | null;
  /** Billed + in progress this UTC month. */
  monthSpentEur: number;
  assignedAt: string;
}

export const adminCustomPlanPath = (userId: string): string => `/api/admin/users/${encodeURIComponent(userId)}/custom-plan`;

/** Read port for the admin users list. */
export interface CustomPlanDirectory {
  forUsers(userIds: readonly string[]): Promise<AdminCustomPlanDto[]>;
}

export const CUSTOM_PLAN_DIRECTORY = Symbol('CUSTOM_PLAN_DIRECTORY');

/** Who is on a custom plan. Features reserved for custom-plan customers (Daily Drops) ask this. */
export interface CustomPlanMembers {
  /** The ids among `userIds` that have a custom plan (one query). */
  withPlan(userIds: readonly string[]): Promise<Set<string>>;
}

export const CUSTOM_PLAN_MEMBERS = Symbol('CUSTOM_PLAN_MEMBERS');

/**
 * What each generation item of a user was billed (charge id = item id), for the usage report.
 * Only captured charges: held ones aren't billed yet, released ones never are.
 */
export interface UsageChargeReader {
  /** Item id → price in micro-euros, for charges created in [from, to). */
  capturedBetween(userId: string, from: Date, to: Date): Promise<Map<string, number>>;
  /** Item id → billed price in micro-euros, for these items' captured charges. */
  capturedFor(userId: string, itemIds: readonly string[]): Promise<Map<string, number>>;
}

export const USAGE_CHARGE_READER = Symbol('USAGE_CHARGE_READER');

/** The user's price for a provider cost (cost × rate × 1.05 × margin); null = not on a custom plan. */
export interface UsagePricer {
  priceEur(userId: string, providerCostUsd: number): Promise<number | null>;
}

export const USAGE_PRICER = Symbol('USAGE_PRICER');

// ---- Billing port (monthly invoices) ----

/** Opaque database transaction handle (the caller's transaction). */
export type UsageTx = { readonly __brand: 'UsageTx' } | object;

export interface UsageLine {
  modelKey: string;
  images: number;
  /** Total of these images in micro-euros, excl. VAT. */
  totalMicros: number;
}

/**
 * What billing needs to invoice usage: captured charges from before `before` that no invoice has
 * claimed yet. Claiming happens in billing's transaction, so a charge is invoiced exactly once.
 */
export interface UsageStatements {
  usersWithUninvoiced(before: Date): Promise<string[]>;
  pending(userId: string, before: Date): Promise<UsageLine[]>;
  claim(tx: UsageTx, userId: string, before: Date, invoiceId: string): Promise<UsageLine[]>;
  /** The lines already claimed by an invoice (for retries). */
  invoiceLines(invoiceId: string): Promise<UsageLine[]>;
}

export const USAGE_STATEMENTS = Symbol('USAGE_STATEMENTS');
