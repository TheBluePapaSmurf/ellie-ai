/**
 * Integration tests (PostgreSQL, `pnpm test:int`). Webhooks are signed locally with Stripe's own
 * test helper and go through the real SDK verification — no network, no Stripe account needed.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import Stripe from 'stripe';
import { ValidationError, newId } from '@ellie/core';
import { createPrismaClient, type DbClient } from '@ellie/db';
import { PrismaCreditLedger } from '@ellie/mod-credits/server';
import { createLogger } from '@ellie/observability';
import { planNetEur } from '../contracts';
import { BillingService } from '../server/billing-service';
import { PrismaBillingStats } from '../server/billing-stats';
import { StripeGateway } from '../server/stripe-gateway';
import type { BillingGateway } from '../domain/billing-events';

const RUN = Boolean(process.env.RUN_DB_TESTS && process.env.DATABASE_URL);
const WEBHOOK_SECRET = 'whsec_test_ellie';
const stripe = new Stripe('sk_test_unused');

describe.runIf(RUN)('billing webhooks (PostgreSQL)', () => {
  let db: DbClient;
  let billing: BillingService;
  let ledger: PrismaCreditLedger;
  const user = `test-${newId()}`;
  const customer = `cus_${newId().slice(0, 8)}`;
  const priceId = `price_${newId().slice(0, 8)}`;
  const planKey = `test-pro-${newId().slice(0, 6)}`;
  const subscription = `sub_${newId().slice(0, 8)}`;

  // The gateway reads subscriptions/invoices fresh from Stripe: serve the last state we "sent".
  const current = new Map<string, Record<string, unknown>>();
  const readCurrent = ((objectId: string) => Promise.resolve(current.get(objectId))) as never;
  vi.spyOn(stripe.subscriptions, 'retrieve').mockImplementation(readCurrent);
  vi.spyOn(stripe.invoices, 'retrieve').mockImplementation(readCurrent);

  const send = (type: string, object: Record<string, unknown>, eventId = `evt_${newId()}`) => {
    current.set(object.id as string, object);
    const payload = JSON.stringify({ id: eventId, object: 'event', type, data: { object }, api_version: '2026-11-18', created: 0, livemode: false, pending_webhooks: 0, request: null });
    const header = stripe.webhooks.generateTestHeaderString({ payload, secret: WEBHOOK_SECRET });
    return billing.handleWebhook(Buffer.from(payload), header);
  };
  const invoicePaid = (reason: string, invoiceId = `in_${newId()}`) =>
    send('invoice.paid', {
      id: invoiceId,
      object: 'invoice',
      customer,
      billing_reason: reason,
      parent: { type: 'subscription_details', subscription_details: { subscription } },
      lines: { object: 'list', data: [{ id: 'il_1', pricing: { type: 'price_details', price_details: { price: priceId } } }] },
    });
  const balance = () => ledger.balance(user);

  beforeAll(async () => {
    db = createPrismaClient(process.env.DATABASE_URL!, { poolSize: 2 });
    ledger = new PrismaCreditLedger(db, 50);
    billing = new BillingService({
      db,
      ledger,
      gateway: new StripeGateway('sk_test_unused', WEBHOOK_SECRET, stripe),
      appUrl: 'http://localhost:3000',
      logger: createLogger({ service: 'test', level: 'silent' }),
    });
    await db.billingPlan.create({
      data: { key: planKey, name: 'Pro', description: '', priceCents: 4900, currency: 'eur', monthlyCredits: 600, stripePriceId: priceId, enabled: false },
    });
    // Created by checkout() before the user is sent to Stripe.
    await db.billingSubscription.create({ data: { userId: user, stripeCustomerId: customer } });
  });

  afterAll(async () => {
    await db.billingSubscription.deleteMany({ where: { userId: user } });
    await db.billingPlan.deleteMany({ where: { key: planKey } });
    await db.creditTransaction.deleteMany({ where: { userId: user } });
    await db.creditReservation.deleteMany({ where: { userId: user } });
    await db.creditAccount.deleteMany({ where: { userId: user } });
    await db.$disconnect();
  });

  it('rejects a webhook with an invalid signature', async () => {
    const payload = Buffer.from(JSON.stringify({ id: 'evt_x', type: 'invoice.paid', data: { object: {} } }));
    await expect(billing.handleWebhook(payload, 't=1,v1=bad')).rejects.toBeInstanceOf(ValidationError);
  });

  it('activates the subscription from subscription events', async () => {
    await send('customer.subscription.created', {
      id: subscription,
      object: 'subscription',
      customer,
      status: 'active',
      cancel_at_period_end: false,
      items: { object: 'list', data: [{ id: 'si_1', price: { id: priceId }, current_period_end: 1_900_000_000 }] },
    });
    expect((await billing.overview(user)).subscription).toMatchObject({ planKey, status: 'active', cancelAtPeriodEnd: false });
  });

  it('values a credit at the net price of the user’s paid plan (admin margin view)', async () => {
    const values = await new PrismaBillingStats(db).netEurPerCredit([user, `test-${newId()}`]);
    expect([...values.keys()]).toEqual([user]);
    expect(values.get(user)).toBeCloseTo(planNetEur(4900) / 600, 10);
  });

  it('grants plan credits once per paid invoice, even when Stripe retries the event', async () => {
    const eventId = `evt_${newId()}`;
    const object = {
      id: `in_${newId()}`,
      object: 'invoice',
      customer,
      billing_reason: 'subscription_create',
      parent: { type: 'subscription_details', subscription_details: { subscription } },
      lines: { object: 'list', data: [{ id: 'il_1', pricing: { type: 'price_details', price_details: { price: priceId } } }] },
    };
    await send('invoice.paid', object, eventId);
    await send('invoice.paid', object, eventId); // retry of the same event
    await send('invoice.paid', object); // a different event for the same invoice
    expect(await balance()).toMatchObject({ balance: 650, fromSubscription: 600 });
  });

  it('spends subscription credits first and expires only their unused part at renewal', async () => {
    const holdId = newId();
    await db.$transaction((tx) => ledger.reserve(tx, user, [{ referenceId: holdId, amount: 100, providerCostUsd: 0.05, modelKey: 'test' }]));
    await db.$transaction((tx) => ledger.capture(tx, holdId));
    expect(await balance()).toMatchObject({ balance: 550, fromSubscription: 500 });

    await invoicePaid('subscription_cycle');
    // 500 unused subscription credits expired; 50 starter credits kept; 600 new.
    expect(await balance()).toMatchObject({ balance: 650, reserved: 0, fromSubscription: 600 });
    expect(await db.creditTransaction.count({ where: { userId: user, type: 'EXPIRE' } })).toBe(1);
  });

  it('never expires credits that are held for running generations', async () => {
    const holdId = newId();
    await db.$transaction((tx) => ledger.reserve(tx, user, [{ referenceId: holdId, amount: 640, providerCostUsd: 0.05, modelKey: 'test' }]));
    await invoicePaid('subscription_cycle');
    // Only 10 were free to expire (650 − 640 held); the hold stays fully covered.
    expect(await balance()).toMatchObject({ balance: 1240, reserved: 640 });
    await db.$transaction((tx) => ledger.release(tx, holdId));
  });

  it('ignores invoices that are not plan periods, and records cancellations', async () => {
    const before = (await balance()).balance;
    await invoicePaid('manual');
    expect((await balance()).balance).toBe(before);

    await send('customer.subscription.deleted', { id: subscription, object: 'subscription', customer, status: 'canceled', items: { object: 'list', data: [] } });
    expect((await billing.overview(user)).subscription.status).toBe('canceled');
  });
  it('keeps mapping the old Stripe price to the plan after an admin price change', async () => {
    // Without a gateway nothing is created at Stripe; the old price moves to the legacy list.
    const admin = new BillingService({ db, ledger, gateway: null, appUrl: 'http://localhost:3000', logger: createLogger({ service: 'test', level: 'silent' }) });
    const plan = await admin.updatePlan(planKey, { priceCents: 5900 });
    expect(plan).toMatchObject({ priceCents: 5900, stripePriceId: null });
    expect((await db.billingPlan.findUniqueOrThrow({ where: { key: planKey } })).legacyPriceIds).toEqual([priceId]);

    // An existing subscriber renews on the old price: still recognised, still granted.
    const grants = () => db.creditTransaction.count({ where: { userId: user, type: 'GRANT' } });
    const before = await grants();
    await invoicePaid('subscription_cycle');
    expect(await grants()).toBe(before + 1);
  });

  it('re-syncs the price and the portal plan list when a plan price changes', async () => {
    const gateway = {
      syncPrices: vi.fn(async () => ({ [planKey]: `price_new_${planKey}` })),
      configurePortal: vi.fn(async () => undefined),
    } as unknown as BillingGateway;
    const admin = new BillingService({ db, ledger, gateway, appUrl: 'http://localhost:3000', logger: createLogger({ service: 'test', level: 'silent' }) });
    await db.billingPlan.update({ where: { key: planKey }, data: { enabled: true } });
    try {
      await admin.updatePlan(planKey, { priceCents: 6900 });
      expect((await db.billingPlan.findUniqueOrThrow({ where: { key: planKey } })).stripePriceId).toBe(`price_new_${planKey}`);
      expect(gateway.configurePortal).toHaveBeenCalledWith(expect.arrayContaining([`price_new_${planKey}`]));
    } finally {
      await db.billingPlan.update({ where: { key: planKey }, data: { enabled: false } });
    }
  });

  it('grants credits as soon as the customer returns from checkout, and only once', async () => {
    const buyer = `test-${newId()}`;
    const buyerCustomer = `cus_${newId()}`;
    const sub = `sub_${newId()}`;
    const session = `cs_${newId().replaceAll('-', '')}`;
    const invoice = {
      id: `in_${newId()}`,
      object: 'invoice',
      status: 'paid',
      customer: buyerCustomer,
      billing_reason: 'subscription_create',
      parent: { type: 'subscription_details', subscription_details: { subscription: sub } },
      lines: { object: 'list', data: [{ id: 'il_1', pricing: { type: 'price_details', price_details: { price: priceId } } }] },
    };
    current.set(sub, {
      id: sub,
      object: 'subscription',
      customer: buyerCustomer,
      status: 'active',
      cancel_at_period_end: false,
      items: { object: 'list', data: [{ id: 'si_1', price: { id: priceId }, current_period_end: 1_900_000_000 }] },
      latest_invoice: invoice,
    });
    const sessionObject = { id: session, object: 'checkout.session', mode: 'subscription', status: 'complete', payment_status: 'paid', client_reference_id: buyer, customer: buyerCustomer, subscription: sub };
    vi.spyOn(stripe.checkout.sessions, 'retrieve').mockResolvedValue(sessionObject as never);
    await db.billingSubscription.create({ data: { userId: buyer, stripeCustomerId: buyerCustomer } });
    try {
      // Someone else can't claim this checkout.
      await expect(billing.confirmCheckout(`other-${newId()}`, session)).rejects.toThrow();

      const overview = await billing.confirmCheckout(buyer, session);
      expect(overview.subscription).toMatchObject({ planKey, status: 'active' });
      expect((await ledger.balance(buyer)).fromSubscription).toBe(600);

      // The webhooks arrive afterwards: nothing is granted twice.
      await send('checkout.session.completed', sessionObject);
      await send('invoice.paid', invoice);
      await billing.confirmCheckout(buyer, session);
      expect(await db.creditTransaction.count({ where: { userId: buyer, type: 'GRANT', idempotencyKey: `invoice:${invoice.id}` } })).toBe(1);
      expect((await ledger.balance(buyer)).fromSubscription).toBe(600);
    } finally {
      await db.billingSubscription.deleteMany({ where: { userId: buyer } });
      await db.creditTransaction.deleteMany({ where: { userId: buyer } });
      await db.creditReservation.deleteMany({ where: { userId: buyer } });
      await db.creditAccount.deleteMany({ where: { userId: buyer } });
    }
  });
});
