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

export interface RedirectDto {
  url: string;
}

export const BILLING_API = '/api/billing';

/** Subscriptions that grant credits and access. */
export const ACTIVE_STATUSES: readonly SubscriptionStatus[] = ['active', 'trialing'];
