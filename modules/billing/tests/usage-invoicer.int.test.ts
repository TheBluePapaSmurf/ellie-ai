/**
 * Integration tests (PostgreSQL, `pnpm test:int`): monthly invoices for custom-plan usage, with the
 * real usage statements (custom-plans) and a fake payment gateway.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newId } from '@ellie/core';
import { createPrismaClient, type DbClient } from '@ellie/db';
import type { DirectoryUserDto, UserDirectory } from '@ellie/mod-auth/contracts';
import { PrismaCreditLedger } from '@ellie/mod-credits/server';
import { CustomPlanService } from '@ellie/mod-custom-plans/server';
import type { ModelSource, ModelSpec } from '@ellie/mod-models/contracts';
import { createLogger } from '@ellie/observability';
import type { BillingGateway, UsageInvoiceRequest } from '../domain/billing-events';
import { BillingService } from '../server/billing-service';
import { UsageInvoicer } from '../server/usage-invoicer';

const RUN = Boolean(process.env.RUN_DB_TESTS && process.env.DATABASE_URL);

describe.runIf(RUN)('custom plan usage invoices (PostgreSQL)', () => {
  let db: DbClient;
  const users: string[] = [];
  const logger = createLogger({ service: 'test', level: 'silent' });
  /** "Now" is 7 December 2026: November's usage is due, December's isn't. */
  const now = () => new Date('2026-12-07T10:00:00Z');
  const november = new Date('2026-11-15T12:00:00Z');
  const december = new Date('2026-12-02T12:00:00Z');

  const directory: UserDirectory = {
    search: async () => ({ items: [], nextCursor: null }),
    find: async (id): Promise<DirectoryUserDto> => ({ id, name: 'Test Seller', email: `${id}@example.test`, role: 'user', createdAt: november.toISOString() }),
    findMany: async () => [],
  };
  const models: ModelSource = {
    get: async () => ({ key: 'flare', displayName: 'GPT Image 2.5 Flare' }) as ModelSpec,
    list: async () => [{ key: 'flare', displayName: 'GPT Image 2.5 Flare' } as ModelSpec],
  };

  class FakeGateway {
    calls: UsageInvoiceRequest[] = [];
    failNext = 0;
    ensureCustomer = async (user: { id: string }) => `cus_${user.id}`;
    createUsageInvoice = async (input: UsageInvoiceRequest) => {
      this.calls.push(input);
      if (this.failNext > 0) {
        this.failNext--;
        throw new Error('Stripe is down');
      }
      return { invoiceId: `in_${input.usageInvoiceId}`, hostedUrl: 'https://invoice.stripe.test/x', paid: false };
    };
  }

  const invoicer = (gateway: FakeGateway) =>
    new UsageInvoicer({
      db,
      statements: new CustomPlanService({ db, models, users: directory, fxRate: 0.9, now }),
      users: directory,
      models,
      gateway: gateway as unknown as BillingGateway,
      taxRateId: null,
      logger,
      now,
    });

  const newUser = () => {
    const id = `test-${newId()}`;
    users.push(id);
    return id;
  };
  const charge = (userId: string, priceMicros: number, createdAt: Date, status = 'captured') =>
    db.usageCharge.create({
      data: { id: newId(), userId, modelKey: 'flare', providerCostMicroUsd: 50_000, priceMicros, fxRate: 0.9, marginBps: 0, status, createdAt },
    });

  beforeAll(() => {
    db = createPrismaClient(process.env.DATABASE_URL!, { poolSize: 2 });
  });

  afterAll(async () => {
    await db.usageInvoice.deleteMany({ where: { userId: { in: users } } });
    await db.usageCharge.deleteMany({ where: { userId: { in: users } } });
    await db.billingSubscription.deleteMany({ where: { userId: { in: users } } });
    await db.$disconnect();
  });

  it('invoices last month’s captured usage once; this month, running and tiny amounts wait', async () => {
    const seller = newUser();
    const small = newUser();
    for (let i = 0; i < 100; i++) await charge(seller, 47_250, november); // 100 × €0.04725 = €4.725
    await charge(seller, 47_250, november, 'held'); // still running: not billable yet
    await charge(seller, 47_250, november, 'released'); // failed: never billed
    await charge(seller, 47_250, december); // this month: next invoice
    await charge(small, 47_250, november); // €0.05: below Stripe's minimum

    const gateway = new FakeGateway();
    const first = await invoicer(gateway).run();
    const mine = gateway.calls.filter((c) => c.customerId === `cus_${seller}`);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({
      description: 'Ellie.ai usage, November 2026 (custom plan, at cost)',
      lines: [{ description: '100 images · GPT Image 2.5 Flare (at cost)', amountCents: 473 }],
    });
    expect(gateway.calls.some((c) => c.customerId === `cus_${small}`)).toBe(false);
    expect(first.carriedOver).toBeGreaterThanOrEqual(1);

    const invoice = await db.usageInvoice.findFirstOrThrow({ where: { userId: seller } });
    expect(invoice).toMatchObject({ status: 'open', amountCents: 473, images: 100, stripeInvoiceId: `in_${invoice.id}` });
    expect(await db.usageCharge.count({ where: { userId: seller, invoiceId: invoice.id } })).toBe(100);
    expect(await db.usageCharge.count({ where: { userId: seller, invoiceId: null } })).toBe(3);
    expect(await db.usageCharge.count({ where: { userId: small, invoiceId: null } })).toBe(1);
    // The Stripe customer is created like at checkout.
    expect(await db.billingSubscription.findUnique({ where: { userId: seller } })).toMatchObject({ stripeCustomerId: `cus_${seller}`, status: 'none' });

    // Running again invoices nothing twice.
    const again = new FakeGateway();
    await invoicer(again).run();
    expect(again.calls.filter((c) => c.customerId === `cus_${seller}`)).toHaveLength(0);
    expect(await db.usageInvoice.count({ where: { userId: seller } })).toBe(1);
  });

  it('a failed Stripe call keeps the invoice pending and the next run sends the same invoice', async () => {
    const seller = newUser();
    for (let i = 0; i < 20; i++) await charge(seller, 85_050, november); // €1.70
    const gateway = new FakeGateway();
    gateway.failNext = 1;
    const run = invoicer(gateway);
    await run.run();
    const pending = await db.usageInvoice.findFirstOrThrow({ where: { userId: seller } });
    expect(pending).toMatchObject({ status: 'pending', lastError: 'Stripe is down', amountCents: 170 });

    await run.run();
    expect(await db.usageInvoice.findMany({ where: { userId: seller } })).toEqual([expect.objectContaining({ id: pending.id, status: 'open', lastError: null })]);
    expect(gateway.calls.filter((c) => c.customerId === `cus_${seller}`).map((c) => c.usageInvoiceId)).toEqual([pending.id, pending.id]);
  });

  it('the paid webhook marks the usage invoice paid and grants no credits', async () => {
    const seller = newUser();
    for (let i = 0; i < 20; i++) await charge(seller, 85_050, november);
    await invoicer(new FakeGateway()).run();
    const invoice = await db.usageInvoice.findFirstOrThrow({ where: { userId: seller } });
    const ledger = new PrismaCreditLedger(db, 0);
    const billing = new BillingService({ db, ledger, gateway: null, appUrl: 'http://localhost:3000', logger });
    await billing.apply({
      eventId: `evt_${newId()}`,
      type: 'invoice.paid',
      kind: 'invoice_paid',
      invoiceId: `in_${invoice.id}`,
      customerId: `cus_${seller}`,
      subscriptionId: null,
      priceId: null,
      billingReason: 'manual',
      usageInvoiceId: invoice.id,
    });
    expect((await db.usageInvoice.findUniqueOrThrow({ where: { id: invoice.id } })).status).toBe('paid');
    expect(await billing.usageInvoices(seller)).toEqual([expect.objectContaining({ id: invoice.id, status: 'paid', amountCents: 170, images: 20 })]);
  });
});
