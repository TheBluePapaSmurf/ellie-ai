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
 */

export interface CreditBalanceDto {
  balance: number;
  reserved: number;
  available: number;
  /** Of the balance: credits from the current subscription period (they expire at renewal). */
  fromSubscription: number;
}

/**
 * Opaque database transaction handle. The ledger runs inside the CALLER's transaction, so a
 * generation and its credit holds commit or roll back together.
 */
export type TransactionHandle = { readonly __brand: 'TransactionHandle' } | object;

export interface CreditHold {
  /** Reference id, e.g. the generation item id (one hold per reference). */
  referenceId: string;
  amount: number;
}

export interface CreditLedger {
  /** Holds credits for all items at once, or throws PAYMENT_REQUIRED and holds nothing. */
  reserve(tx: TransactionHandle, userId: string, holds: CreditHold[]): Promise<void>;
  /** Spends a held amount. Returns false if the hold was already settled (idempotent). */
  capture(tx: TransactionHandle, referenceId: string): Promise<boolean>;
  /** Returns a held amount. Returns false if the hold was already settled (idempotent). */
  release(tx: TransactionHandle, referenceId: string): Promise<boolean>;
  /** Releases many holds in one go (bulk cancel). Returns how many were still held. */
  releaseMany(tx: TransactionHandle, referenceIds: readonly string[]): Promise<number>;
  /** Adds credits once per idempotency key (starter credits, subscription renewals, admin). */
  grant(tx: TransactionHandle, userId: string, amount: number, idempotencyKey: string, note: string): Promise<boolean>;
  balance(userId: string): Promise<CreditBalanceDto>;
  /**
   * Subscription period started (or plan changed): unused credits of the previous period expire
   * (never credits that are held for running generations), then the plan's credits are added.
   * Once per idempotency key (e.g. the Stripe invoice id).
   */
  renewSubscription(tx: TransactionHandle, userId: string, credits: number, idempotencyKey: string, note: string): Promise<boolean>;
}

export const CREDIT_LEDGER = Symbol('CREDIT_LEDGER');

/** Credits every new account receives during the alpha (before subscriptions exist). */
export const ALPHA_STARTER_CREDITS = 300;

export const CREDITS_API = '/api/credits';

/** Shared client cache key, so every UI showing the balance reads one cached request. */
export const CREDITS_QUERY_KEY = ['credits', 'balance'] as const;

/** Read port for the admin overview. */
export interface CreditStats {
  totals(since: Date): Promise<{ granted: number; captured: number; expired: number }>;
}

export const CREDIT_STATS = Symbol('CREDIT_STATS');
