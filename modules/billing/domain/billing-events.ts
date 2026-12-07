/**
 * Provider-neutral billing events. The Stripe gateway translates raw webhooks into these, so the
 * business rules below never depend on Stripe's payload shapes (which change between API versions).
 */
export interface SubscriptionState {
  customerId: string;
  subscriptionId: string;
  priceId: string | null;
  status: string;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
}

export interface PaidInvoice {
  invoiceId: string;
  customerId: string;
  subscriptionId: string | null;
  priceId: string | null;
  billingReason: string | null;
  /** Set on custom-plan usage invoices (our usage_invoices id); they never grant credits. */
  usageInvoiceId: string | null;
}

export type BillingEvent = { eventId: string; type: string } & (
  | {
      kind: 'checkout_completed';
      userId: string;
      customerId: string;
      subscriptionId: string | null;
      /** Current subscription and its paid first invoice, when read from the provider: applied at once. */
      subscription: SubscriptionState | null;
      invoice: PaidInvoice | null;
    }
  | ({ kind: 'subscription_changed' } & SubscriptionState)
  | { kind: 'subscription_deleted'; customerId: string; subscriptionId: string }
  | ({ kind: 'invoice_paid' } & PaidInvoice)
  | { kind: 'ignored' }
);

/** The webhook isn't signed by the provider (or the payload was altered). Other errors mean "retry later". */
export class InvalidWebhookSignatureError extends Error {
  constructor(reason: string) {
    super(`Invalid webhook signature: ${reason}`);
    this.name = 'InvalidWebhookSignatureError';
  }
}

/** Port to the payment provider. */
export interface BillingGateway {
  ensureCustomer(user: { id: string; email: string; name: string }, existingCustomerId: string | null): Promise<string>;
  createCheckout(input: { customerId: string; priceId: string; userId: string; planKey: string; successUrl: string; cancelUrl: string }): Promise<string>;
  createPortal(input: { customerId: string; returnUrl: string }): Promise<string>;
  /**
   * Verifies the signature and normalises the event. Throws on an invalid signature. Webhooks can
   * arrive out of order, so subscription/invoice state is read fresh from the provider, not from the payload.
   */
  parseEvent(rawBody: Buffer, signature: string): Promise<BillingEvent>;
  /**
   * Reads a Checkout Session the customer just returned from. A completed subscription checkout becomes
   * a `checkout_completed` event (with subscription state and paid first invoice); otherwise null.
   */
  checkoutCompletion(sessionId: string): Promise<Extract<BillingEvent, { kind: 'checkout_completed' }> | null>;
  /** Creates (or finds) a recurring monthly price per plan; returns plan key → price id. */
  syncPrices(plans: { key: string; name: string; description: string; priceCents: number; currency: string }[]): Promise<Record<string, string>>;
  /**
   * Creates or updates the self-service portal (plan switching between these prices, cancel at period
   * end, payment method, invoices). Upgrades start a new period at once (new credits); downgrades wait
   * for the period end.
   */
  configurePortal(priceIds: string[]): Promise<void>;
  /**
   * One-off invoice for a custom-plan user's usage (lines in euro cents, excl. VAT; optional tax rate).
   * Charged automatically when the customer has a default payment method, otherwise sent by email.
   * Idempotent per `usageInvoiceId`.
   */
  createUsageInvoice(input: UsageInvoiceRequest): Promise<{ invoiceId: string; hostedUrl: string | null; paid: boolean }>;
}

export interface UsageInvoiceRequest {
  customerId: string;
  usageInvoiceId: string;
  description: string;
  lines: { description: string; amountCents: number }[];
  taxRateId: string | null;
}

/** Invoices that start a (new) credit period. Other reasons (manual, threshold) don't grant credits. */
export const CREDIT_GRANTING_REASONS = new Set(['subscription_create', 'subscription_cycle', 'subscription_update']);

export function normaliseStatus(status: string): string {
  const known = ['active', 'trialing', 'past_due', 'canceled', 'incomplete', 'unpaid'];
  return known.includes(status) ? status : status === 'incomplete_expired' ? 'canceled' : 'none';
}
