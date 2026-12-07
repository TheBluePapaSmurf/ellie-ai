import Stripe from 'stripe';
import { InvalidWebhookSignatureError, type BillingEvent, type BillingGateway, type PaidInvoice, type SubscriptionState, type UsageInvoiceRequest } from '../domain/billing-events';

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
    if (event.type === 'checkout.session.completed') {
      // Also grants the first invoice's credits: no need to wait for (or subscribe to) `invoice.paid`.
      return this.readCheckout(event.data.object.id, { eventId: event.id, type: event.type });
    }
    return toBillingEvent(await this.withCurrentState(event));
  }

  async checkoutCompletion(sessionId: string): Promise<CheckoutCompleted | null> {
    const event = await this.readCheckout(sessionId, { eventId: `checkout-return:${sessionId}`, type: 'checkout.session.returned' });
    return event.kind === 'checkout_completed' ? event : null;
  }

  private async readCheckout(sessionId: string, base: { eventId: string; type: string }): Promise<BillingEvent> {
    const session = await this.stripe.checkout.sessions.retrieve(sessionId);
    if (session.status !== 'complete' || !['paid', 'no_payment_required'].includes(session.payment_status)) return { ...base, kind: 'ignored' };
    const subscriptionId = id(session.subscription);
    const subscription = subscriptionId ? await this.stripe.subscriptions.retrieve(subscriptionId, { expand: ['latest_invoice'] }) : null;
    return checkoutEvent(base, session, subscription);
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

  async createUsageInvoice(input: UsageInvoiceRequest): Promise<{ invoiceId: string; hostedUrl: string | null; paid: boolean }> {
    const key = `usage-invoice:${input.usageInvoiceId}`;
    // A retry after Stripe's 24 h idempotency window must not invoice twice: look for an earlier attempt first.
    const earlier = await this.stripe.invoices.search({ query: `metadata['usageInvoiceId']:'${input.usageInvoiceId}'`, limit: 1 });
    const found = earlier.data.find((inv) => inv.status !== 'draft' && inv.status !== 'void');
    if (found) return { invoiceId: found.id!, hostedUrl: found.hosted_invoice_url ?? null, paid: found.status === 'paid' };
    const customer = await this.stripe.customers.retrieve(input.customerId);
    const automatic = !customer.deleted && Boolean(customer.invoice_settings?.default_payment_method ?? customer.default_source);
    const draft = await this.stripe.invoices.create(
      {
        customer: input.customerId,
        currency: 'eur',
        description: input.description,
        // Only the lines below: never sweep in other pending invoice items.
        pending_invoice_items_behavior: 'exclude',
        collection_method: automatic ? 'charge_automatically' : 'send_invoice',
        ...(automatic ? {} : { days_until_due: 14 }),
        ...(input.taxRateId ? { default_tax_rates: [input.taxRateId] } : {}),
        auto_advance: true,
        metadata: { usageInvoiceId: input.usageInvoiceId },
      },
      { idempotencyKey: key },
    );
    for (const [index, line] of input.lines.entries()) {
      await this.stripe.invoiceItems.create(
        { customer: input.customerId, invoice: draft.id, currency: 'eur', amount: line.amountCents, description: line.description },
        { idempotencyKey: `${key}:line:${index}` },
      );
    }
    let invoice = draft.status === 'draft' ? await this.stripe.invoices.finalizeInvoice(draft.id!, {}, { idempotencyKey: `${key}:finalize` }) : draft;
    if (!automatic && invoice.status === 'open') invoice = await this.stripe.invoices.sendInvoice(invoice.id!, {}, { idempotencyKey: `${key}:send` });
    return { invoiceId: invoice.id!, hostedUrl: invoice.hosted_invoice_url ?? null, paid: invoice.status === 'paid' };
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
    case 'checkout.session.completed':
      return checkoutEvent(base, event.data.object, null);
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
      return { ...base, kind: 'subscription_changed', ...subscriptionState(event.data.object) };
    case 'customer.subscription.deleted': {
      const sub = event.data.object;
      return { ...base, kind: 'subscription_deleted', customerId: id(sub.customer)!, subscriptionId: sub.id };
    }
    case 'invoice.paid':
      return { ...base, kind: 'invoice_paid', ...paidInvoice(event.data.object) };
    default:
      return { ...base, kind: 'ignored' };
  }
}

type CheckoutCompleted = Extract<BillingEvent, { kind: 'checkout_completed' }>;

/** A completed subscription checkout; `subscription` (with `latest_invoice` expanded) when read fresh. */
function checkoutEvent(base: { eventId: string; type: string }, session: Stripe.Checkout.Session, subscription: Stripe.Subscription | null): CheckoutCompleted | (typeof base & { kind: 'ignored' }) {
  const userId = session.client_reference_id ?? session.metadata?.userId ?? null;
  const customerId = id(session.customer);
  if (!userId || !customerId || session.mode !== 'subscription') return { ...base, kind: 'ignored' };
  const invoice = subscription && typeof subscription.latest_invoice === 'object' ? subscription.latest_invoice : null;
  return {
    ...base,
    kind: 'checkout_completed',
    userId,
    customerId,
    subscriptionId: id(session.subscription),
    subscription: subscription ? subscriptionState(subscription) : null,
    invoice: invoice?.status === 'paid' ? paidInvoice(invoice) : null,
  };
}

function subscriptionState(sub: Stripe.Subscription): SubscriptionState {
  const item = sub.items.data[0];
  return {
    customerId: id(sub.customer)!,
    subscriptionId: sub.id,
    priceId: item?.price.id ?? null,
    status: sub.status,
    currentPeriodEnd: item?.current_period_end ? new Date(item.current_period_end * 1000) : null,
    cancelAtPeriodEnd: sub.cancel_at_period_end,
  };
}

function paidInvoice(invoice: Stripe.Invoice): PaidInvoice {
  // The plan's own line, not a proration line ("unused time on <old plan>") after a plan change.
  const lines = invoice.lines.data;
  const line = lines.find((l) => l.parent?.subscription_item_details && !l.parent.subscription_item_details.proration) ?? lines.at(-1);
  return {
    invoiceId: invoice.id!,
    customerId: id(invoice.customer)!,
    subscriptionId: id(invoice.parent?.subscription_details?.subscription),
    priceId: id(line?.pricing?.price_details?.price),
    billingReason: invoice.billing_reason ?? null,
    usageInvoiceId: invoice.metadata?.usageInvoiceId ?? null,
  };
}
