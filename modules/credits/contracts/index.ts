import { z } from 'zod';

/**
 * Public contract of the credits module.
 *
 * | Situation                         | Ledger action                         |
 * |-----------------------------------|---------------------------------------|
 * | generation requested              | reserve (per item)                    |
 * | item succeeded                    | capture that item                     |
 * | item failed for good              | release that item                     |
 * | automatic retry                   | nothing (hold stays, idempotent)      |
 * | batch partly succeeded            | per item: only successes are captured |
 * | cancelled before processing       | release the queued items              |
 * | hold stuck (crash/bug)            | reconciler releases after a timeout   |
 *
 * Users on a custom plan (pay-as-you-go, see custom-plans) are funded by a `MeteredFunding`
 * port instead of their balance: the same calls, but a hold becomes a usage charge at cost.
 */

export interface CreditBalanceDto {
  balance: number;
  reserved: number;
  available: number;
  /** Of the balance: credits from the current subscription period (they expire at renewal). */
  fromSubscription: number;
  /** `custom`: the user is on a custom plan and pays per use; the balance isn't spent. */
  funding: 'credits' | 'custom';
}

/**
 * Opaque database transaction handle. The ledger runs inside the CALLER's transaction, so a
 * generation and its credit holds commit or roll back together.
 */
export type TransactionHandle = { readonly __brand: 'TransactionHandle' } | object;

export interface CreditHold {
  /** Reference id, e.g. the generation item id (one hold per reference). */
  referenceId: string;
  /**
   * Credits, in tenths (e.g. 4.6): `creditsForCost` of the up-front estimate. 0 = free for credit
   * users (revisions, slides Ellie draws herself): no hold is placed on the balance.
   */
  amount: number;
  /** What this item costs us at the provider (batch already halved); null = unknown. Custom plans bill this. */
  providerCostUsd: number | null;
  /** Model used (shown on usage statements). */
  modelKey: string;
}

/** What an item really cost, known once it is done. */
export interface CaptureActual {
  /** USD, batch discount already applied. Undefined = unknown (the hold's estimate stays). */
  providerCostUsd?: number;
}

/** Outcome of a capture. */
export interface CaptureResult {
  /** False: the hold was already settled (nothing changed). */
  settled: boolean;
  /** Credits taken from the balance (the real cost, never more than the hold); 0 for custom plans. */
  credits: number;
}

export interface CreditLedger {
  /** Holds credits for all items at once, or throws PAYMENT_REQUIRED and holds nothing. */
  reserve(tx: TransactionHandle, userId: string, holds: CreditHold[]): Promise<void>;
  /**
   * Spends a held amount, exactly once (idempotent: `settled: false` the second time).
   * `actual.providerCostUsd`: what the provider really billed (from tokens). Credit users pay
   * `creditsForCost` of it at the rates of the hold, never more than the hold (the rest goes back);
   * custom plans are charged that cost in euros. Without it the whole hold is spent.
   */
  capture(tx: TransactionHandle, referenceId: string, actual?: CaptureActual): Promise<CaptureResult>;
  /** Returns a held amount. Returns false if the hold was already settled (idempotent). */
  release(tx: TransactionHandle, referenceId: string): Promise<boolean>;
  /** Releases many holds in one go (bulk cancel). Returns how many were still held. */
  releaseMany(tx: TransactionHandle, referenceIds: readonly string[]): Promise<number>;
  /** Adds credits once per idempotency key (starter credits, subscription renewals, admin). */
  grant(tx: TransactionHandle, userId: string, amount: number, idempotencyKey: string, note: string): Promise<boolean>;
  balance(userId: string): Promise<CreditBalanceDto>;
  /** Whether `reserve` would succeed right now (holds nothing). For up-front checks such as Daily Drops. */
  canCover(userId: string, holds: CreditHold[]): Promise<boolean>;
  /**
   * Subscription period started (or plan changed): unused credits of the previous period expire
   * (never credits that are held for running generations), then the plan's credits are added.
   * Once per idempotency key (e.g. the Stripe invoice id).
   */
  renewSubscription(tx: TransactionHandle, userId: string, credits: number, idempotencyKey: string, note: string): Promise<boolean>;
}

export const CREDIT_LEDGER = Symbol('CREDIT_LEDGER');

/**
 * Port for users whose generations are NOT paid from their credit balance (custom plan,
 * implemented by custom-plans). The ledger asks it first; every method says whether it handled
 * the call, so credit users are unaffected. Runs in the caller's transaction like the ledger.
 */
export interface MeteredFunding {
  isMetered(userId: string): Promise<boolean>;
  /** Takes the holds for a metered user (or throws PAYMENT_REQUIRED and takes nothing). False = not metered. */
  reserve(tx: TransactionHandle, userId: string, holds: CreditHold[]): Promise<boolean>;
  /**
   * Settles a metered hold. Returns 'none' when there is no metered hold with this id. A capture
   * with `actual.providerCostUsd` re-prices the charge at that cost (same rate and margin).
   */
  settle(tx: TransactionHandle, referenceId: string, to: 'captured' | 'released', actual?: CaptureActual): Promise<'settled' | 'already' | 'none'>;
  /** Releases the metered holds among these ids; returns every id it owns (settled now or before). */
  releaseMany(tx: TransactionHandle, referenceIds: readonly string[]): Promise<{ owned: string[]; released: number }>;
  /** Null = not metered (credits decide). */
  canCover(userId: string, holds: CreditHold[]): Promise<boolean | null>;
}

export const METERED_FUNDING = Symbol('METERED_FUNDING');

/** Credits every new account receives during the alpha (before subscriptions exist). */
export const ALPHA_STARTER_CREDITS = 300;

export const CREDITS_API = '/api/credits';

/** Shared client cache key, so every UI showing the balance reads one cached request. */
export const CREDITS_QUERY_KEY = ['credits', 'balance'] as const;

// ---- Credits from token costs ----

/**
 * What one credit is worth in euros of AI cost: credits = token cost (EUR) / this value. Admins
 * change it in Admin → Plans (stored in `credit_settings`); this is the value of a fresh database.
 * Chosen 2026-12-09: €0.0043 keeps ≥ 30% margin on every plan (docs/research/credit-pricing.md).
 */
export const DEFAULT_CREDIT_VALUE_EUR = 0.0043;

/** Credits are counted in tenths (4.6 credits); the database stores tenths as whole numbers. */
export const CREDIT_STEP = 0.1;

export interface CreditRates {
  /** Euros per US dollar (USD_EUR_RATE). */
  fxRate: number;
  /** Euros of AI cost one credit pays for. */
  creditValueEur: number;
}

/**
 * Credits for a provider cost: USD → EUR → credits, rounded UP to a tenth (a tenth is the
 * smallest charge; nothing costs 0 unless it cost nothing). The ONE conversion rule: holds,
 * captures, the Studio's "± credits" and Daily Drops previews all use it.
 */
export function creditsForCost(costUsd: number, rates: CreditRates): number {
  if (!(costUsd > 0)) return 0;
  const tenths = Math.ceil((costUsd * rates.fxRate) / rates.creditValueEur / CREDIT_STEP - 1e-9);
  return Math.max(1, tenths) / 10;
}

/** Rounds a sum of credits to tenths (floating point sums such as 4.6 + 4.6 + 4.6). */
export function roundCredits(credits: number): number {
  return Math.round(credits * 10) / 10;
}

/** Port: the current conversion rates (cached briefly; an admin change applies within a minute). */
export interface CreditPricer {
  rates(): Promise<CreditRates>;
  /** `creditsForCost` at the current rates; null cost (model without costs) → null. */
  creditsFor(costUsd: number | null): Promise<number | null>;
}

export const CREDIT_PRICER = Symbol('CREDIT_PRICER');

export const CreditSettingsInput = z.object({
  /** Euros of AI cost per credit. */
  creditValueEur: z.number().positive().max(1),
});
export type CreditSettingsInput = z.infer<typeof CreditSettingsInput>;

export interface CreditSettingsDto {
  creditValueEur: number;
  /** Euros per US dollar used for the conversion (environment, not editable here). */
  fxRate: number;
  updatedAt: string | null;
}

export const ADMIN_CREDIT_SETTINGS_API = '/api/admin/credit-settings';

/** Estimated credits per image (incl. headroom) for one model, per format. */
export interface CreditPriceDto {
  modelKey: string;
  /** Any format. Null = the model has no cost price (can't be used). */
  direct: number | null;
  batch: number | null;
  /** Per aspect ratio, when recent images of that format give a better estimate. */
  byAspectRatio: Record<string, { direct: number | null; batch: number | null }>;
}

export const CREDIT_PRICES_API = '/api/credits/prices';
export const CREDIT_PRICES_QUERY_KEY = ['credits', 'prices'] as const;

/** Read port for the admin overview. */
export interface CreditStats {
  totals(since: Date): Promise<{ granted: number; captured: number; expired: number }>;
  /** Credits spent (captured) per user per UTC day ("2026-12-09"), from `since` on. */
  spentByUserDay(since: Date): Promise<{ userId: string; day: string; credits: number }[]>;
}

export const CREDIT_STATS = Symbol('CREDIT_STATS');
