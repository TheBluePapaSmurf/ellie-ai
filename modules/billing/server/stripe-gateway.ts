import Stripe from 'stripe';
import { InvalidWebhookSignatureError, type BillingEvent, type BillingGateway } from '../domain/billing-events';

const id = (value: string | { id: string } | null | undefined): string | null =>
  value == null ? null : typeof value === 'string' ? value : value.id;

/** Marks the Customer Portal configuration this app manages (found again by `billing:sync`). */
const PORTAL_METADATA = { app: 'ellie' } as const;

/**
 * Stripe product tax code of every plan: "Software as a service (SaaS) – business use" (sellers buy for
 * their shop). Required by Stripe Managed Payments and used by Stripe Tax to pick the VAT rate.
 */
const PLAN_TAX_CODE = 'txcd_10103001';

/** Stripe adapter: the only place that knows Stripe's SDK and payload shapes. */
export class StripeGateway implements BillingGateway {
  private readonly stripe: Stripe;
  private portalConfigurationId: string | null = null;

  constructor(
    secretKey: string,
    private readonly webhookSecret: string | undefined,
    /** Tests inject a client with stubbed reads; production builds its own. */
    client?: Stripe,
  ) {
    this.stripe = client ?? new Stripe(secretKey, { maxNetworkRetries: 2, appInfo: { name: 'Ellie.ai' } });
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
    // Our managed configuration (plan switching); without it Stripe falls back to the dashboard default.
    const configuration = await this.findPortalConfiguration();
    const session = await this.stripe.billingPortal.sessions.create({
      customer: input.customerId,
      return_url: input.returnUrl,
      ...(configuration ? { configuration } : {}),
    });
    return session.url;
  }

  async parseEvent(rawBody: Buffer, signature: string): Promise<BillingEvent> {
    if (!this.webhookSecret) throw new Error('STRIPE_WEBHOOK_SECRET is not configured');
    let event: Stripe.Event;
    try {
      event = this.stripe.webhooks.constructEvent(rawBody, signature, this.webhookSecret);
    } catch (error) {
      throw new InvalidWebhookSignatureError(error instanceof Error ? error.message : String(error));
    }
    return toBillingEvent(await this.withCurrentState(event));
  }

  /**
   * Stripe doesn't guarantee delivery order (e.g. `subscription.created` with status "incomplete" can
   * arrive after `subscription.updated` → "active"), and payload shapes follow the endpoint's API
   * version. Reading the object fresh through the SDK solves both.
   */
  private async withCurrentState(event: Stripe.Event): Promise<Stripe.Event> {
    switch (event.type) {
      case 'customer.subscription.created':
      case 'customer.subscription.updated': {
        const subscription = await this.stripe.subscriptions.retrieve(event.data.object.id);
        return { ...event, data: { ...event.data, object: subscription } } as Stripe.Event;
      }
      case 'invoice.paid': {
        const invoice = await this.stripe.invoices.retrieve(event.data.object.id!);
        return { ...event, data: { ...event.data, object: invoice } } as Stripe.Event;
      }
      default:
        return event;
    }
  }

  async configurePortal(priceIds: string[]): Promise<void> {
    const prices = await Promise.all(priceIds.map((priceId) => this.stripe.prices.retrieve(priceId)));
    const byProduct = new Map<string, string[]>();
    for (const price of prices) {
      const product = id(price.product)!;
      byProduct.set(product, [...(byProduct.get(product) ?? []), price.id]);
    }
    const features = {
      customer_update: { enabled: true, allowed_updates: ['email', 'name', 'address', 'tax_id'] },
      invoice_history: { enabled: true },
      payment_method_update: { enabled: true },
      // Cancelling keeps the plan (and its credits) until the paid period ends.
      subscription_cancel: { enabled: true, mode: 'at_period_end', proration_behavior: 'none' },
      subscription_update: {
        enabled: true,
        default_allowed_updates: ['price'],
        products: [...byProduct].map(([product, productPrices]) => ({ product, prices: productPrices })),
        // Upgrade: a new period starts now (unused time credited), so its invoice grants the new
        // plan's credits at once. Downgrade: takes effect at the next renewal (no credit reset mid-period).
        billing_cycle_anchor: 'now',
        proration_behavior: 'create_prorations',
        schedule_at_period_end: { conditions: [{ type: 'decreasing_item_amount' }] },
      },
    } satisfies Stripe.BillingPortal.ConfigurationCreateParams.Features;

    const existing = await this.findPortalConfiguration();
    if (existing) {
      await this.stripe.billingPortal.configurations.update(existing, { active: true, features });
    } else {
      const created = await this.stripe.billingPortal.configurations.create({ name: 'Ellie.ai', features, metadata: PORTAL_METADATA });
      this.portalConfigurationId = created.id;
    }
  }

  private async findPortalConfiguration(): Promise<string | null> {
    if (this.portalConfigurationId) return this.portalConfigurationId;
    for await (const configuration of this.stripe.billingPortal.configurations.list({ limit: 100 })) {
      if (configuration.metadata?.app === PORTAL_METADATA.app) {
        this.portalConfigurationId = configuration.id;
        break;
      }
    }
    return this.portalConfigurationId;
  }

  async syncPrices(plans: { key: string; name: string; description: string; priceCents: number; currency: string }[]): Promise<Record<string, string>> {
    const result: Record<string, string> = {};
    for (const plan of plans) {
      // Lookup key includes amount + currency: changing a price creates a new Stripe price.
      const lookupKey = `ellie_${plan.key}_${plan.priceCents}_${plan.currency}_monthly`;
      const existing = await this.stripe.prices.list({ lookup_keys: [lookupKey], limit: 1, expand: ['data.product'] });
      const found = existing.data[0];
      if (found) {
        // Products created before the tax code was set get it now (Checkout refuses them otherwise).
        const product = found.product as Stripe.Product | string;
        if (typeof product !== 'string' && id(product.tax_code) !== PLAN_TAX_CODE) {
          await this.stripe.products.update(product.id, { tax_code: PLAN_TAX_CODE });
        }
        result[plan.key] = found.id;
        continue;
      }
      const price = await this.stripe.prices.create({
        currency: plan.currency,
        unit_amount: plan.priceCents,
        recurring: { interval: 'month' },
        lookup_key: lookupKey,
        product_data: { name: `Ellie.ai ${plan.name}`, tax_code: PLAN_TAX_CODE, metadata: { planKey: plan.key } },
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
      // The plan's own line, not a proration line ("unused time on <old plan>") after a plan change.
      const lines = invoice.lines.data;
      const line = lines.find((l) => l.parent?.subscription_item_details && !l.parent.subscription_item_details.proration) ?? lines.at(-1);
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
