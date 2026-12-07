/**
 * Unit tests for the Stripe adapter. Webhooks are signed with Stripe's own test helper and parsed by
 * the real SDK; reads from Stripe are stubbed on an injected client, so no network or account is needed.
 */
import { describe, expect, it, vi } from 'vitest';
import Stripe from 'stripe';
import { InvalidWebhookSignatureError } from '../domain/billing-events';
import { StripeGateway } from '../server/stripe-gateway';

const SECRET = 'whsec_unit_ellie';

function setup() {
  const client = new Stripe('sk_test_unused');
  const gateway = new StripeGateway('sk_test_unused', SECRET, client);
  const signed = (type: string, object: Record<string, unknown>) => {
    const payload = JSON.stringify({ id: 'evt_1', object: 'event', type, data: { object }, api_version: '2026-11-18', created: 0, livemode: false, pending_webhooks: 0, request: null });
    return { body: Buffer.from(payload), signature: client.webhooks.generateTestHeaderString({ payload, secret: SECRET }) };
  };
  return { client, gateway, signed };
}

const subscription = (status: string, price = 'price_pro') => ({
  id: 'sub_1',
  object: 'subscription',
  customer: 'cus_1',
  status,
  cancel_at_period_end: false,
  items: { object: 'list', data: [{ id: 'si_1', price: { id: price }, current_period_end: 1_900_000_000 }] },
});

describe('StripeGateway', () => {
  it('refuses a payload that is not signed with the webhook secret', async () => {
    const { gateway } = setup();
    await expect(gateway.parseEvent(Buffer.from('{}'), 't=1,v1=bad')).rejects.toBeInstanceOf(InvalidWebhookSignatureError);
  });

  it('applies the current subscription state, not a stale event payload (out-of-order delivery)', async () => {
    const { client, gateway, signed } = setup();
    const retrieve = vi.spyOn(client.subscriptions, 'retrieve').mockResolvedValue(subscription('active') as never);
    // `created` (still "incomplete") delivered after the subscription was already paid and active.
    const { body, signature } = signed('customer.subscription.created', subscription('incomplete'));
    expect(await gateway.parseEvent(body, signature)).toMatchObject({ kind: 'subscription_changed', status: 'active', priceId: 'price_pro', customerId: 'cus_1' });
    expect(retrieve).toHaveBeenCalledWith('sub_1');
  });

  it('takes the plan price from the plan line, not from a proration line after an upgrade', async () => {
    const { client, gateway, signed } = setup();
    const invoice = {
      id: 'in_1',
      object: 'invoice',
      customer: 'cus_1',
      billing_reason: 'subscription_update',
      parent: { type: 'subscription_details', subscription_details: { subscription: 'sub_1' } },
      lines: {
        object: 'list',
        data: [
          { id: 'il_1', parent: { type: 'subscription_item_details', subscription_item_details: { proration: true } }, pricing: { type: 'price_details', price_details: { price: 'price_starter' } } },
          { id: 'il_2', parent: { type: 'subscription_item_details', subscription_item_details: { proration: false } }, pricing: { type: 'price_details', price_details: { price: 'price_pro' } } },
        ],
      },
    };
    vi.spyOn(client.invoices, 'retrieve').mockResolvedValue(invoice as never);
    const { body, signature } = signed('invoice.paid', { id: 'in_1', object: 'invoice' });
    expect(await gateway.parseEvent(body, signature)).toMatchObject({
      kind: 'invoice_paid',
      invoiceId: 'in_1',
      priceId: 'price_pro',
      subscriptionId: 'sub_1',
      billingReason: 'subscription_update',
    });
  });

  it('turns a completed checkout into plan state plus the paid first invoice (no wait for invoice.paid)', async () => {
    const { client, gateway, signed } = setup();
    const session = { id: 'cs_1', object: 'checkout.session', mode: 'subscription', status: 'complete', payment_status: 'paid', client_reference_id: 'user-1', customer: 'cus_1', subscription: 'sub_1' };
    vi.spyOn(client.checkout.sessions, 'retrieve').mockResolvedValue(session as never);
    const retrieveSub = vi.spyOn(client.subscriptions, 'retrieve').mockResolvedValue({
      ...subscription('active'),
      latest_invoice: {
        id: 'in_1',
        object: 'invoice',
        status: 'paid',
        customer: 'cus_1',
        billing_reason: 'subscription_create',
        parent: { type: 'subscription_details', subscription_details: { subscription: 'sub_1' } },
        lines: { object: 'list', data: [{ id: 'il_1', pricing: { type: 'price_details', price_details: { price: 'price_pro' } } }] },
      },
    } as never);

    const expected = {
      kind: 'checkout_completed',
      userId: 'user-1',
      customerId: 'cus_1',
      subscription: { status: 'active', priceId: 'price_pro' },
      invoice: { invoiceId: 'in_1', priceId: 'price_pro', billingReason: 'subscription_create' },
    };
    // Webhook path…
    const { body, signature } = signed('checkout.session.completed', { id: 'cs_1', object: 'checkout.session' });
    expect(await gateway.parseEvent(body, signature)).toMatchObject({ ...expected, eventId: 'evt_1' });
    expect(retrieveSub).toHaveBeenCalledWith('sub_1', { expand: ['latest_invoice'] });
    // …and the return-from-checkout path give the same result.
    expect(await gateway.checkoutCompletion('cs_1')).toMatchObject({ ...expected, eventId: 'checkout-return:cs_1' });
  });

  it('does not confirm a checkout that is not paid yet', async () => {
    const { client, gateway } = setup();
    vi.spyOn(client.checkout.sessions, 'retrieve').mockResolvedValue({ id: 'cs_2', mode: 'subscription', status: 'open', payment_status: 'unpaid' } as never);
    expect(await gateway.checkoutCompletion('cs_2')).toBeNull();
  });

  it('creates the portal configuration once, then updates it and uses it for portal sessions', async () => {
    const { client, gateway } = setup();
    vi.spyOn(client.prices, 'retrieve').mockImplementation(
      ((priceId: string) => Promise.resolve({ id: priceId, product: priceId === 'price_business' ? 'prod_b' : 'prod_a' })) as never,
    );
    const configurations: { id: string; metadata: Record<string, string> }[] = [{ id: 'bpc_dashboard', metadata: {} }];
    vi.spyOn(client.billingPortal.configurations, 'list').mockImplementation((() => configurations) as never);
    const create = vi.spyOn(client.billingPortal.configurations, 'create').mockResolvedValue({ id: 'bpc_ellie' } as never);
    const update = vi.spyOn(client.billingPortal.configurations, 'update').mockResolvedValue({} as never);
    const session = vi.spyOn(client.billingPortal.sessions, 'create').mockResolvedValue({ url: 'https://billing.stripe.test/p' } as never);

    await gateway.configurePortal(['price_starter', 'price_business']);
    expect(create).toHaveBeenCalledOnce();
    const features = create.mock.calls[0]![0]!.features;
    expect(features.subscription_update).toMatchObject({
      enabled: true,
      products: [
        { product: 'prod_a', prices: ['price_starter'] },
        { product: 'prod_b', prices: ['price_business'] },
      ],
      billing_cycle_anchor: 'now',
      schedule_at_period_end: { conditions: [{ type: 'decreasing_item_amount' }] },
    });
    expect(features.subscription_cancel).toMatchObject({ enabled: true, mode: 'at_period_end' });

    await gateway.configurePortal(['price_starter']);
    expect(create).toHaveBeenCalledOnce();
    expect(update).toHaveBeenCalledWith('bpc_ellie', expect.objectContaining({ active: true }));

    await gateway.createPortal({ customerId: 'cus_1', returnUrl: 'http://localhost:3000/account' });
    expect(session).toHaveBeenCalledWith({ customer: 'cus_1', return_url: 'http://localhost:3000/account', configuration: 'bpc_ellie' });
  });

  it('gives plan products a tax code, also products synced before (Checkout requires it)', async () => {
    const { client, gateway } = setup();
    vi.spyOn(client.prices, 'list').mockImplementation(
      ((params: { lookup_keys: string[] }) =>
        Promise.resolve({
          data: params.lookup_keys[0]!.startsWith('ellie_pro_') ? [{ id: 'price_pro', product: { id: 'prod_pro', tax_code: null } }] : [],
        })) as never,
    );
    const updateProduct = vi.spyOn(client.products, 'update').mockResolvedValue({} as never);
    const createPrice = vi.spyOn(client.prices, 'create').mockResolvedValue({ id: 'price_new' } as never);
    const plan = { name: 'Plan', description: '', priceCents: 1900, currency: 'eur' };
    expect(await gateway.syncPrices([{ ...plan, key: 'pro' }, { ...plan, key: 'starter' }])).toEqual({ pro: 'price_pro', starter: 'price_new' });
    expect(updateProduct).toHaveBeenCalledWith('prod_pro', { tax_code: 'txcd_10103001' });
    expect(createPrice.mock.calls[0]![0]!.product_data).toMatchObject({ tax_code: 'txcd_10103001' });
  });

  it('finds an earlier managed portal configuration instead of creating a duplicate', async () => {
    const { client, gateway } = setup();
    vi.spyOn(client.prices, 'retrieve').mockResolvedValue({ id: 'price_pro', product: 'prod_a' } as never);
    vi.spyOn(client.billingPortal.configurations, 'list').mockImplementation((() => [{ id: 'bpc_old', metadata: { app: 'ellie' } }]) as never);
    const create = vi.spyOn(client.billingPortal.configurations, 'create');
    const update = vi.spyOn(client.billingPortal.configurations, 'update').mockResolvedValue({} as never);
    await gateway.configurePortal(['price_pro']);
    expect(create).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledWith('bpc_old', expect.anything());
  });

  describe('usage invoices (custom plan)', () => {
    const request = {
      customerId: 'cus_1',
      usageInvoiceId: 'inv-row-1',
      description: 'Ellie.ai usage, December 2026',
      lines: [
        { description: '100 images · Flare (at cost)', amountCents: 473 },
        { description: '3 images · Flash (at cost)', amountCents: 26 },
      ],
      taxRateId: 'txr_vat21',
    };
    const stub = (client: Stripe, customer: object) => {
      vi.spyOn(client.invoices, 'search').mockResolvedValue({ data: [] } as never);
      vi.spyOn(client.customers, 'retrieve').mockResolvedValue(customer as never);
      const create = vi.spyOn(client.invoices, 'create').mockResolvedValue({ id: 'in_1', status: 'draft' } as never);
      const item = vi.spyOn(client.invoiceItems, 'create').mockResolvedValue({} as never);
      const finalize = vi.spyOn(client.invoices, 'finalizeInvoice').mockResolvedValue({ id: 'in_1', status: 'open', hosted_invoice_url: 'https://invoice.stripe.test/i' } as never);
      const send = vi.spyOn(client.invoices, 'sendInvoice').mockResolvedValue({ id: 'in_1', status: 'open', hosted_invoice_url: 'https://invoice.stripe.test/i' } as never);
      return { create, item, finalize, send };
    };

    it('charges a saved card automatically: only our lines, VAT rate, idempotent per invoice row', async () => {
      const { client, gateway } = setup();
      const { create, item, send } = stub(client, { id: 'cus_1', invoice_settings: { default_payment_method: 'pm_1' } });
      const result = await gateway.createUsageInvoice(request);
      expect(create).toHaveBeenCalledWith(
        expect.objectContaining({
          customer: 'cus_1',
          currency: 'eur',
          pending_invoice_items_behavior: 'exclude',
          collection_method: 'charge_automatically',
          default_tax_rates: ['txr_vat21'],
          metadata: { usageInvoiceId: 'inv-row-1' },
        }),
        { idempotencyKey: 'usage-invoice:inv-row-1' },
      );
      expect(item).toHaveBeenCalledTimes(2);
      expect(item).toHaveBeenCalledWith(expect.objectContaining({ invoice: 'in_1', amount: 473, currency: 'eur' }), { idempotencyKey: 'usage-invoice:inv-row-1:line:0' });
      expect(send).not.toHaveBeenCalled();
      expect(result).toEqual({ invoiceId: 'in_1', hostedUrl: 'https://invoice.stripe.test/i', paid: false });
    });

    it('without a saved payment method the invoice is emailed (14 days)', async () => {
      const { client, gateway } = setup();
      const { create, send } = stub(client, { id: 'cus_1', invoice_settings: { default_payment_method: null } });
      await gateway.createUsageInvoice({ ...request, taxRateId: null });
      expect(create).toHaveBeenCalledWith(expect.objectContaining({ collection_method: 'send_invoice', days_until_due: 14 }), expect.anything());
      expect(create.mock.calls[0]![0]).not.toHaveProperty('default_tax_rates');
      expect(send).toHaveBeenCalled();
    });

    it('a retry finds the earlier invoice instead of invoicing twice', async () => {
      const { client, gateway } = setup();
      const { create } = stub(client, {});
      vi.spyOn(client.invoices, 'search').mockResolvedValue({ data: [{ id: 'in_old', status: 'paid', hosted_invoice_url: null }] } as never);
      expect(await gateway.createUsageInvoice(request)).toEqual({ invoiceId: 'in_old', hostedUrl: null, paid: true });
      expect(create).not.toHaveBeenCalled();
    });
  });
});
