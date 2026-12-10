import { z } from 'zod';

/**
 * Public contract of the custom-plans module.
 *
 * A custom plan (assigned by an admin) replaces credits with pay-as-you-go at cost: every
 * generation item is recorded as a usage charge priced at the provider cost converted to euros
 * (no margin, user decision 2026-12-09), and the customer's real cloud usage is booked per day as a
 * cloud charge (storage, downloads, compute; it replaced the 5% hosting surcharge). There's no
 * balance limit, only an optional monthly cap over both. Billing invoices them once a month through Stripe.
 */

export interface UsagePricing {
  /** Euros per US dollar (provider prices are in USD). */
  fxRate: number;
  /**
   * Hosting surcharge in basis points. Only for re-checking charges made before real cloud costs
   * (they carry 500 = 5%); new charges have none.
   */
  overheadBps?: number;
}

/**
 * Price of one item in micro-euros (€ × 1e6), excl. VAT: the real AI cost (tokens) in euros.
 * Single source for API, worker and Studio.
 */
export function usagePriceMicros(providerCostUsd: number, pricing: UsagePricing): number {
  return Math.round(providerCostUsd * pricing.fxRate * (1 + (pricing.overheadBps ?? 0) / 10_000) * 1_000_000);
}

/** Cloud cost kinds booked per day for custom-plan customers. */
export const CLOUD_COST_KINDS = ['storage', 'egress', 'compute'] as const;
export type CloudCostKind = (typeof CLOUD_COST_KINDS)[number];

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
  monthlyCapEur: number | null;
  /** UTC month this summary covers, e.g. "2026-12". */
  month: string;
  /** Finished images this month (billed). */
  spentEur: number;
  /** Images still in progress (billed when they succeed, dropped when they fail). */
  heldEur: number;
  images: number;
  /** Cloud costs booked this month (storage, downloads, compute; per finished day). */
  cloudEur: number;
  /** This month's platform fee (booked on the first day, or prorated from the plan's start). */
  platformEur: number;
  byModel: UsageByModelDto[];
  /** Per image, for every image model with a known cost price. */
  prices: ModelPriceDto[];
}

export const CUSTOM_PLAN_API = '/api/custom-plan';
export const CUSTOM_PLAN_QUERY_KEY = ['custom-plan', 'usage'] as const;

// ---- Admin ----

export const AssignCustomPlanInput = z.object({
  /** Null = no monthly cap. */
  monthlyCapEur: z.number().positive().max(1_000_000).nullable(),
});
export type AssignCustomPlanInput = z.infer<typeof AssignCustomPlanInput>;

export interface AdminCustomPlanDto {
  userId: string;
  monthlyCapEur: number | null;
  /** Billed + in progress + cloud costs + platform fee this UTC month. */
  monthSpentEur: number;
  platformFee: PlatformFeeTermsDto;
  assignedAt: string;
}

export const adminCustomPlanPath = (userId: string): string => `/api/admin/users/${encodeURIComponent(userId)}/custom-plan`;

// ---- Platform fee (fixed per customer per month; changes apply from NEXT month only) ----

/** A customer's platform fee now and next month. */
export interface PlatformFeeTermsDto {
  /** This month's rate, € excl. VAT. */
  currentEur: number;
  /** Next month's rate (what an admin change made). */
  nextEur: number;
  /** True when next month uses the customer's own rate instead of the default. */
  customNext: boolean;
}

/** Null = back to the default (for a customer's own rate). */
export const PlatformFeeInput = z.object({ amountEur: z.number().min(0).max(10_000).nullable() });
export type PlatformFeeInput = z.infer<typeof PlatformFeeInput>;

export interface PlatformFeeGroupDto {
  group: string;
  costEur: number;
  services: string[];
}

/** Last month's fixed costs shared by the users active then; null parts = no billing data. */
export interface PlatformFeeSuggestionDto {
  /** The month the costs are from ("2026-11"). */
  month: string;
  exportConfigured: boolean;
  /** Fixed groups of the bill (database, redis, worker, web, network, other). */
  groups: PlatformFeeGroupDto[];
  /** Worker job time charged per use (taken off the worker's cost). */
  workerJobsEur: number;
  fixedEur: number | null;
  activeUsers: number;
  perUserEur: number | null;
}

export interface AdminPlatformFeeDto {
  /** "2026-12". */
  month: string;
  nextMonth: string;
  currentEur: number;
  nextEur: number;
  suggestion: PlatformFeeSuggestionDto;
}

export const ADMIN_PLATFORM_FEE_API = '/api/admin/platform-fee';
export const adminUserPlatformFeePath = (userId: string): string => `/api/admin/users/${encodeURIComponent(userId)}/platform-fee`;

/** A captured (billed or to be billed) charge, as the admin's overcharge check reads it. */
export interface CapturedChargeRow {
  itemId: string;
  userId: string;
  modelKey: string;
  /** What the customer was charged, micro-euros excl. VAT. */
  priceMicros: number;
  /** The rate the charge was priced at. */
  fxRate: number;
  /** The margin it carried (history: 0 since 2026-12-09). */
  marginBps: number;
  /** The hosting surcharge it carried (500 before real cloud costs, 0 since). */
  overheadBps: number;
}

/** Read port for the admin users list. */
export interface CustomPlanDirectory {
  forUsers(userIds: readonly string[]): Promise<AdminCustomPlanDto[]>;
  /** Every captured charge created since `since` (admin overcharge check; read-only). */
  capturedSince(since: Date): Promise<CapturedChargeRow[]>;
  /** Captured image charges + booked cloud charges per user per UTC day ("2026-12-09"), micro-euros excl. VAT, from `since` on. */
  chargedByUserDay(since: Date): Promise<{ userId: string; day: string; priceMicros: number }[]>;
  /** Booked cloud charges and platform fee per customer for one UTC month ("2026-12"), micro-euros (admin cloud check). */
  cloudChargedForMonth(month: string): Promise<{ userId: string; cloudMicros: number; platformMicros: number }[]>;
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
  /** Cloud charges per day, the platform fee and the cap of a UTC month ("2026-12"); null = no plan and nothing booked. */
  monthCosts(userId: string, month: string): Promise<MonthCostsRow | null>;
}

/** One booked cloud day: usage and micro-euros per kind. */
export interface CloudDayCostRow {
  /** "2026-12-09". */
  day: string;
  storageGibDays: number;
  egressGib: number;
  computeSeconds: number;
  storageMicros: number;
  egressMicros: number;
  computeMicros: number;
}

export interface MonthCostsRow {
  cloud: CloudDayCostRow[];
  /** The month's platform fee as booked; null = none (yet). */
  platform: { priceMicros: number; days: number; daysInMonth: number } | null;
  /** The plan's cap now; null = no cap or no plan. */
  monthlyCapEur: number | null;
  /** Image charges still held (in progress) this month: they count toward the cap. */
  heldMicros: number;
}

export const USAGE_CHARGE_READER = Symbol('USAGE_CHARGE_READER');

/** The user's price for a provider cost (cost × rate); null = not on a custom plan. */
export interface UsagePricer {
  priceEur(userId: string, providerCostUsd: number): Promise<number | null>;
}

export const USAGE_PRICER = Symbol('USAGE_PRICER');

// ---- Billing port (monthly invoices) ----

/** Opaque database transaction handle (the caller's transaction). */
export type UsageTx = { readonly __brand: 'UsageTx' } | object;

export interface UsageLine {
  /** Image model, or `cloud:<kind>` for a cloud line. */
  modelKey: string;
  /** Images (0 for cloud lines). */
  images: number;
  /** Total of these images in micro-euros, excl. VAT. */
  totalMicros: number;
  /** Set on cloud lines: what kind and over how many days. */
  cloud?: { kind: CloudCostKind; days: number };
  /** Set on platform fee lines: the month ("2026-12") it's for. */
  platform?: { month: string };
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
