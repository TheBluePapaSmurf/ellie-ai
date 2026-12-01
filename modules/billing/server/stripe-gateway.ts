import Stripe from 'stripe';
import type { BillingEvent, BillingGateway } from '../domain/billing-events';

const id = (value: string | { id: string } | null | undefined): string | null =>
  value == null ? null : typeof value === 'string' ? value : value.id;

/** Stripe adapter: the only place that knows Stripe's SDK and payload shapes. */
export class StripeGateway implements BillingGateway {
  private readonly stripe: Stripe;

  constructor(
    secretKey: string,
    private readonly webhookSecret: string | undefined,
  ) {
    this.stripe = new Stripe(secretKey, { maxNetworkRetries: 2, appInfo: { name: 'Ellie.ai' } });
  }

  async ensureCustomer(user: { id: string; email: string; name: string }, existingCustomerId: string | null): Promise<string> {
    if (existingCustomerId) return existingCustomerId;
    const customer = await this.stripe.customers.create(
      { email: user.email, name: user.name, metadata: { userId: user.id } },
      // Same user → same customer, even if two checkout clicks race.
      { idempotencyKey: `customer:${user.id}` },
    );
    return customer.id;
  }

  async createCheckout(input: { customerId: string; priceId: string; userId: string; planKey: string; successUrl: string; cancelUrl: string }): Promise<string> {
    const session = await this.stripe.checkout.sessions.create({
      mode: 'subscription',
      customer: input.customerId,
      client_reference_id: input.userId,
      line_items: [{ price: input.priceId, quantity: 1 }],
      success_url: input.successUrl,
      cancel_url: input.cancelUrl,
      allow_promotion_codes: true,
      subscription_data: { metadata: { userId: input.userId, planKey: input.planKey } },
      metadata: { userId: input.userId, planKey: input.planKey },
    });
    if (!session.url) throw new Error('Stripe returned no checkout URL');
    return session.url;
  }

  async createPortal(input: { customerId: string; returnUrl: string }): Promise<string> {
    const session = await this.stripe.billingPortal.sessions.create({ customer: input.customerId, return_url: input.returnUrl });
    return session.url;
  }

  parseEvent(rawBody: Buffer, signature: string): BillingEvent {
    if (!this.webhookSecret) throw new Error('STRIPE_WEBHOOK_SECRET is not configured');
    return toBillingEvent(this.stripe.webhooks.constructEvent(rawBody, signature, this.webhookSecret));
  }

  async syncPrices(plans: { key: string; name: string; description: string; priceCents: number; currency: string }[]): Promise<Record<string, string>> {
    const result: Record<string, string> = {};
    for (const plan of plans) {
      // Lookup key includes amount + currency: changing a price creates a new Stripe price.
      const lookupKey = `ellie_${plan.key}_${plan.priceCents}_${plan.currency}_monthly`;
      const existing = await this.stripe.prices.list({ lookup_keys: [lookupKey], limit: 1 });
      if (existing.data[0]) {
        result[plan.key] = existing.data[0].id;
        continue;
      }
      const price = await this.stripe.prices.create({
        currency: plan.currency,
        unit_amount: plan.priceCents,
        recurring: { interval: 'month' },
        lookup_key: lookupKey,
        product_data: { name: `Ellie.ai ${plan.name}`, metadata: { planKey: plan.key } },
        metadata: { planKey: plan.key },
      });
      result[plan.key] = price.id;
    }
    return result;
  }
}

/** Stripe event → BillingEvent. Exported for tests (signed fixtures go through the real SDK parser). */
export function toBillingEvent(event: Stripe.Event): BillingEvent {
  const base = { eventId: event.id, type: event.type };
  switch (event.type) {
    case 'checkout.session.completed': {
      const session = event.data.object;
      const userId = session.client_reference_id ?? session.metadata?.userId ?? null;
      const customerId = id(session.customer);
      if (!userId || !customerId || session.mode !== 'subscription') return { ...base, kind: 'ignored' };
      return { ...base, kind: 'checkout_completed', userId, customerId, subscriptionId: id(session.subscription) };
    }
    case 'customer.subscription.created':
    case 'customer.subscription.updated': {
      const sub = event.data.object;
      const item = sub.items.data[0];
      return {
        ...base,
        kind: 'subscription_changed',
        customerId: id(sub.customer)!,
        subscriptionId: sub.id,
        priceId: item?.price.id ?? null,
        status: sub.status,
        currentPeriodEnd: item?.current_period_end ? new Date(item.current_period_end * 1000) : null,
        cancelAtPeriodEnd: sub.cancel_at_period_end,
      };
    }
    case 'customer.subscription.deleted': {
      const sub = event.data.object;
      return { ...base, kind: 'subscription_deleted', customerId: id(sub.customer)!, subscriptionId: sub.id };
    }
    case 'invoice.paid': {
      const invoice = event.data.object;
      const line = invoice.lines.data[0];
      return {
        ...base,
        kind: 'invoice_paid',
        invoiceId: invoice.id!,
        customerId: id(invoice.customer)!,
        subscriptionId: id(invoice.parent?.subscription_details?.subscription),
        priceId: id(line?.pricing?.price_details?.price),
        billingReason: invoice.billing_reason ?? null,
      };
    }
    default:
      return { ...base, kind: 'ignored' };
  }
}
