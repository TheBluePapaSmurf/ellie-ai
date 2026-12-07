import { z } from 'zod';

/** Public contract of the billing module. */

export interface PlanDto {
  key: string;
  name: string;
  description: string;
  priceCents: number;
  currency: string;
  monthlyCredits: number;
}

export type SubscriptionStatus = 'none' | 'active' | 'trialing' | 'past_due' | 'canceled' | 'incomplete' | 'unpaid';

export interface SubscriptionDto {
  planKey: string | null;
  status: SubscriptionStatus;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
}

export interface BillingOverviewDto {
  /** False when Stripe isn't configured in this environment (plans are shown, checkout is off). */
  configured: boolean;
  plans: PlanDto[];
  subscription: SubscriptionDto;
}

export const CheckoutInput = z.object({ planKey: z.string().min(1) });
export type CheckoutInput = z.infer<typeof CheckoutInput>;

/** Sent by the account page when Stripe Checkout returns (`?session_id=`): applies the payment at once. */
export const ConfirmCheckoutInput = z.object({ sessionId: z.string().regex(/^cs_[A-Za-z0-9_]+$/) });
export type ConfirmCheckoutInput = z.infer<typeof ConfirmCheckoutInput>;

export interface RedirectDto {
  url: string;
}

export const BILLING_API = '/api/billing';

/** A monthly invoice for custom-plan usage (amounts excl. VAT). */
export interface UsageInvoiceDto {
  id: string;
  /** Usage before this moment (start of a UTC month) is on the invoice. */
  periodEnd: string;
  amountCents: number;
  images: number;
  status: 'pending' | 'open' | 'paid';
  /** Stripe's hosted invoice page (pay / download), when created. */
  hostedUrl: string | null;
}

export const USAGE_INVOICES_API = '/api/billing/usage-invoices';

/** Subscriptions that grant credits and access. */
export const ACTIVE_STATUSES: readonly SubscriptionStatus[] = ['active', 'trialing'];

// ---- Admin ----

export interface AdminPlanDto extends PlanDto {
  enabled: boolean;
  sortOrder: number;
  stripePriceId: string | null;
}

export const UpdatePlanInput = z
  .object({
    name: z.string().trim().min(1).max(40),
    description: z.string().trim().max(200),
    priceCents: z.number().int().min(100).max(1_000_000),
    monthlyCredits: z.number().int().min(1).max(1_000_000),
    enabled: z.boolean(),
    sortOrder: z.number().int(),
  })
  .partial();
export type UpdatePlanInput = z.infer<typeof UpdatePlanInput>;

export interface SubscriptionCount {
  planKey: string | null;
  status: string;
  count: number;
}

/** Read port for the admin overview. */
export interface BillingStats {
  subscriptions(): Promise<SubscriptionCount[]>;
  /** Monthly recurring revenue of active/trialing subscriptions, in cents per currency. */
  mrr(): Promise<{ currency: string; cents: number }[]>;
  /** Current subscription (plan + status) of these users; users without one are left out. */
  subscriptionsOf(userIds: readonly string[]): Promise<{ userId: string; planKey: string | null; status: SubscriptionStatus }[]>;
}

export const BILLING_STATS = Symbol('BILLING_STATS');
