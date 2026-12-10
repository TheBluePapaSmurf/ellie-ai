/**
 * Integration tests (PostgreSQL, `pnpm test:int`): the admin write path, the user's usage summary
 * and the ledger routing between credits and the custom plan.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NotFoundError, newId } from '@ellie/core';
import { createPrismaClient, type DbClient } from '@ellie/db';
import type { UserDirectory } from '@ellie/mod-auth/contracts';
import { PrismaCreditLedger } from '@ellie/mod-credits/server';
import type { ModelSource, ModelSpec } from '@ellie/mod-models/contracts';
import {
  DEFAULT_CLOUD_PRICES,
  GIB,
  type CloudBillGroupDto,
  type CloudBillStats,
  type CloudUsageRow,
  type CloudUsageStats,
} from '@ellie/mod-cloud-usage/contracts';
import { CloudCostBooker } from '../server/cloud-cost-booker';
import { PlatformFees } from '../server/platform-fees';
import { CustomPlanService } from '../server/custom-plan-service';
import { PrismaMeteredFunding } from '../server/metered-funding';

const RUN = Boolean(process.env.RUN_DB_TESTS && process.env.DATABASE_URL);

describe.runIf(RUN)('custom plans (PostgreSQL)', () => {
  let db: DbClient;
  let plans: CustomPlanService;
  let ledger: PrismaCreditLedger;
  const users: string[] = [];
  const known = new Set<string>();
  const directory: UserDirectory = {
    search: async () => ({ items: [], nextCursor: null }),
    find: async (id) =>
      known.has(id)
        ? {
            id,
            name: 'Seller',
            email: 'seller@example.test',
            role: 'user',
            createdAt: new Date().toISOString(),
          }
        : null,
    findMany: async () => [],
  };
  // A typical Flare call costs $0.05 here (1,000 input tokens × $50 per 1M), $0.025 at batch prices.
  const flare = {
    key: 'flare',
    displayName: 'GPT Image 2.5 Flare',
    params: {
      costs: {
        direct: { textInput: 50, imageInput: 50, audioInput: 0, output: 0 },
        batch: { textInput: 25, imageInput: 25, audioInput: 0, output: 0 },
        typical: { inputTokens: 1_000, outputTokens: 0 },
      },
    },
  } as unknown as ModelSpec;
  const unpriced = { key: 'mystery', displayName: 'Mystery', params: {} } as unknown as ModelSpec;
  const models: ModelSource = { get: async () => flare, list: async () => [flare, unpriced] };

  const newUser = () => {
    const id = `test-${newId()}`;
    users.push(id);
    known.add(id);
    return id;
  };
  const hold = (providerCostUsd: number | null = 0.05) => ({ referenceId: newId(), amount: 20, providerCostUsd, modelKey: 'flare' });

  beforeAll(() => {
    db = createPrismaClient(process.env.DATABASE_URL!, { poolSize: 2 });
    plans = new CustomPlanService({ db, models, users: directory, fxRate: 0.9 });
    ledger = new PrismaCreditLedger(db, 100, new PrismaMeteredFunding(db, 0.9));
  });

  afterAll(async () => {
    await db.usageCharge.deleteMany({ where: { userId: { in: users } } });
    await db.cloudCharge.deleteMany({ where: { userId: { in: users } } });
    await db.platformFee.deleteMany({ where: { OR: [{ userId: { in: users } }, { month: { gte: '2031' } }] } });
    await db.platformFeeRate.deleteMany({ where: { effectiveMonth: { gte: '2031' } } });
    await db.customPlan.deleteMany({ where: { userId: { in: users } } });
    await db.creditTransaction.deleteMany({ where: { userId: { in: users } } });
    await db.creditReservation.deleteMany({ where: { userId: { in: users } } });
    await db.creditAccount.deleteMany({ where: { userId: { in: users } } });
    await db.$disconnect();
  });

  it('an admin gives, changes and removes the plan; only registered users', async () => {
    const user = newUser();
    await expect(plans.assign('admin-1', `test-unknown-${newId()}`, { monthlyCapEur: null })).rejects.toBeInstanceOf(NotFoundError);

    expect(await plans.assign('admin-1', user, { monthlyCapEur: 250 })).toMatchObject({ userId: user, monthlyCapEur: 250, monthSpentEur: 0 });
    expect(await db.customPlan.findUnique({ where: { userId: user } })).toMatchObject({ monthlyCapCents: 25_000, assignedBy: 'admin-1' });
    expect(await plans.assign('admin-2', user, { monthlyCapEur: null })).toMatchObject({ monthlyCapEur: null });
    expect((await ledger.balance(user)).funding).toBe('custom');

    await plans.remove(user);
    expect(await plans.forUsers([user])).toEqual([]);
    expect((await ledger.balance(user)).funding).toBe('credits');
  });

  it('routes holds: credits for credit users, usage charges for custom-plan users (balance untouched)', async () => {
    const creditUser = newUser();
    const customUser = newUser();
    await plans.assign('admin-1', customUser, { monthlyCapEur: null });

    const a = hold();
    const b = hold();
    await db.$transaction((tx) => ledger.reserve(tx, creditUser, [a]));
    await db.$transaction((tx) => ledger.reserve(tx, customUser, [b]));
    expect(await ledger.balance(creditUser)).toMatchObject({ reserved: 20, funding: 'credits' });
    expect(await ledger.balance(customUser)).toMatchObject({ balance: 100, reserved: 0, funding: 'custom' });

    expect((await db.$transaction((tx) => ledger.capture(tx, b.referenceId))).settled).toBe(true);
    expect((await db.$transaction((tx) => ledger.capture(tx, b.referenceId))).settled).toBe(false); // exactly once
    expect((await db.$transaction((tx) => ledger.capture(tx, a.referenceId))).settled).toBe(true);
    expect(await ledger.balance(creditUser)).toMatchObject({ balance: 80, reserved: 0 });
    expect(await db.usageCharge.findUniqueOrThrow({ where: { id: b.referenceId } })).toMatchObject({
      status: 'captured',
      priceMicros: 45_000,
    }); // $0.05 × 0.9, no surcharge

    // Captured with the real provider cost (from tokens): billed at that cost, at the hold's rate.
    const d = hold();
    await db.$transaction((tx) => ledger.reserve(tx, customUser, [d]));
    expect(
      (await db.$transaction((tx) => ledger.capture(tx, d.referenceId, { providerCostUsd: 0.02 })))
        .settled,
    ).toBe(true);
    expect(
      (await db.$transaction((tx) => ledger.capture(tx, d.referenceId, { providerCostUsd: 0.02 })))
        .settled,
    ).toBe(false);
    expect(await db.usageCharge.findUniqueOrThrow({ where: { id: d.referenceId } })).toMatchObject({
      status: 'captured',
      providerCostMicroUsd: 20_000,
      priceMicros: 18_000,
    });

    // Equal to the hold: the hold's price. Higher than the hold: never more than the hold (logged).
    const e = hold();
    await db.$transaction((tx) => ledger.reserve(tx, customUser, [e]));
    await db.$transaction((tx) => ledger.capture(tx, e.referenceId, { providerCostUsd: 0.05 }));
    expect(await db.usageCharge.findUniqueOrThrow({ where: { id: e.referenceId } })).toMatchObject({
      providerCostMicroUsd: 50_000,
      priceMicros: 45_000,
    });
    const f = hold();
    await db.$transaction((tx) => ledger.reserve(tx, customUser, [f]));
    await db.$transaction((tx) => ledger.capture(tx, f.referenceId, { providerCostUsd: 0.08 }));
    expect(await db.usageCharge.findUniqueOrThrow({ where: { id: f.referenceId } })).toMatchObject({
      status: 'captured',
      providerCostMicroUsd: 80_000,
      priceMicros: 45_000,
    });

    // A charge finished before the margin and the 5% were dropped keeps its price (history).
    const old = await db.usageCharge.create({
      data: {
        id: newId(),
        userId: customUser,
        modelKey: 'flare',
        providerCostMicroUsd: 50_000,
        priceMicros: 51_975,
        fxRate: 0.9,
        marginBps: 1000,
        overheadBps: 500,
        status: 'captured',
        createdAt: new Date('2026-12-08T10:00:00Z'),
      },
    });
    const g = hold();
    await db.$transaction((tx) => ledger.reserve(tx, customUser, [g]));
    expect(await db.usageCharge.findUniqueOrThrow({ where: { id: g.referenceId } })).toMatchObject({
      marginBps: 0,
      overheadBps: 0,
      priceMicros: 45_000,
    });
    await db.$transaction((tx) => ledger.capture(tx, g.referenceId, { providerCostUsd: 0.05 }));
    expect(await db.usageCharge.findUniqueOrThrow({ where: { id: old.id } })).toMatchObject({
      priceMicros: 51_975,
      marginBps: 1000,
      overheadBps: 500,
      status: 'captured',
    });

    // The admin's overcharge check reads captured charges from a day on (held ones aren't billed yet).
    const mine = (await plans.capturedSince(new Date('2026-12-08T00:00:00Z'))).filter(
      (r) => r.userId === customUser,
    );
    expect(mine.find((r) => r.itemId === old.id)).toEqual({
      itemId: old.id,
      userId: customUser,
      modelKey: 'flare',
      priceMicros: 51_975,
      fxRate: 0.9,
      marginBps: 1000,
      overheadBps: 500,
    });
    expect(mine.map((r) => r.itemId)).toEqual(
      expect.arrayContaining([b.referenceId, d.referenceId, g.referenceId]),
    );
    expect(
      (await plans.capturedSince(new Date('2099-01-01T00:00:00Z'))).filter(
        (r) => r.userId === customUser,
      ),
    ).toEqual([]);
    // The admin's margin view: captured charges per user per UTC day.
    const perDay = (await plans.chargedByUserDay(new Date('2026-12-08T00:00:00Z'))).filter((r) => r.userId === customUser);
    const captured = await db.usageCharge.findMany({ where: { userId: customUser, status: 'captured' }, select: { priceMicros: true, createdAt: true } });
    const dayOf = (d: Date) => d.toISOString().slice(0, 10);
    expect(perDay).toEqual(
      [...new Set(captured.map((c) => dayOf(c.createdAt)))].sort().map((day) => ({
        userId: customUser,
        day,
        priceMicros: captured.filter((c) => dayOf(c.createdAt) === day).reduce((sum, c) => sum + c.priceMicros, 0),
      })),
    );

    // Removing the plan doesn't strand a running image: it settles as usage.
    const c = hold();
    await db.$transaction((tx) => ledger.reserve(tx, customUser, [c]));
    await plans.remove(customUser);
    expect(await db.$transaction((tx) => ledger.releaseMany(tx, [c.referenceId]))).toBe(1);
    expect((await db.usageCharge.findUniqueOrThrow({ where: { id: c.referenceId } })).status).toBe('released');
  });

  it('shows the user this month’s usage, the cap and the price per image', async () => {
    const user = newUser();
    await plans.assign('admin-1', user, { monthlyCapEur: 10 });
    const done = hold();
    const running = hold();
    await db.$transaction((tx) => ledger.reserve(tx, user, [done, running]));
    await db.$transaction((tx) => ledger.capture(tx, done.referenceId));

    expect(await plans.usage(user)).toMatchObject({
      active: true,
      monthlyCapEur: 10,
      spentEur: 0.05, // €0.045, shown to the cent
      heldEur: 0.05,
      images: 1,
      cloudEur: 0,
      byModel: [{ modelKey: 'flare', displayName: 'GPT Image 2.5 Flare', images: 1, eur: 0.05 }],
    });
    // Models without a cost price aren't offered on a custom plan.
    const { prices } = await plans.usage(user);
    expect(prices.map((p) => p.modelKey)).toEqual(['flare']);
    // About a typical image + 20% headroom (no estimator here: the typical call).
    expect(prices[0]!.directEur).toBeCloseTo(0.054, 4);
    expect(prices[0]!.batchEur).toBeCloseTo(0.027, 4);
    expect(await plans.forUsers([user])).toEqual([
      expect.objectContaining({ monthSpentEur: 0.09 }),
    ]);
  });

  it('canCover checks the monthly cap (and refuses models without a cost price)', async () => {
    const user = newUser();
    await plans.assign('admin-1', user, { monthlyCapEur: 0.1 });
    expect(await ledger.canCover(user, [hold(), hold()])).toBe(true); // €0.09
    expect(await ledger.canCover(user, [hold(), hold(), hold()])).toBe(false);
    expect(await ledger.canCover(user, [hold(null)])).toBe(false);
    const credits = newUser();
    expect(await ledger.canCover(credits, [hold(), hold(), hold(), hold(), hold()])).toBe(true); // 100 credits
    expect(
      await ledger.canCover(
        credits,
        Array.from({ length: 6 }, () => hold()),
      ),
    ).toBe(false);
  });

  describe('cloud costs', () => {
    const quiet = { info: () => undefined, warn: () => undefined };
    /** Usage as cloud-usage reports it: fixed rows for the users asked about. */
    const usageOf = (rows: CloudUsageRow[]): CloudUsageStats => ({
      byUserDay: async () => rows,
      forDay: async (day, ids) => rows.filter((r) => r.day === day && ids.includes(r.userId)),
    });
    const usage = (
      userId: string,
      day: string,
      storageGib: number,
      egressGib: number | null,
      workerSeconds: number,
    ): CloudUsageRow => ({
      userId,
      day,
      storageBytes: storageGib * GIB,
      egressBytes: egressGib === null ? null : egressGib * GIB,
      apiMs: 0,
      workerMs: workerSeconds * 1000,
    });

    it('books each finished day once, only for custom-plan customers, at the prices of that moment', async () => {
      const custom = newUser();
      const credits = newUser();
      await plans.assign('admin-1', custom, { monthlyCapEur: null });
      const day = new Date().toISOString().slice(0, 10);
      const rows = [usage(custom, day, 31, 1, 1000), usage(credits, day, 31, 1, 1000)];
      let prices = { ...DEFAULT_CLOUD_PRICES };
      const booker = new CloudCostBooker({
        db,
        usage: usageOf(rows),
        prices: { current: async () => prices },
        fxRate: 0.9,
        logger: quiet,
      });

      expect(await booker.bookDay(day)).toBe(1);
      const booked = await db.cloudCharge.findUniqueOrThrow({
        where: { userId_day: { userId: custom, day: new Date(day) } },
      });
      // December: 31 GiB × $0.02 / 31 = $0.02; 1 GiB egress $0.12; worker 1000 s × $0.000022 = $0.022; × 0.9.
      expect(booked).toMatchObject({
        storageMicros: 18_000,
        egressMicros: 108_000,
        computeMicros: 19_800,
        priceMicros: 145_800,
        fxRate: 0.9,
        invoiceId: null,
      });
      expect(await db.cloudCharge.count({ where: { userId: credits } })).toBe(0);

      // Booked once: a price change later never touches a booked day.
      prices = { ...DEFAULT_CLOUD_PRICES, egressUsdPerGib: 1 };
      expect(await booker.bookDay(day)).toBe(0);
      expect(
        (await db.cloudCharge.findUniqueOrThrow({ where: { id: booked.id } })).priceMicros,
      ).toBe(145_800);

      // Shown to the customer and the admin, and part of what's used against the cap.
      expect((await plans.usage(custom)).cloudEur).toBe(0.15);
      expect(await plans.forUsers([custom])).toEqual([
        expect.objectContaining({ monthSpentEur: 0.15 }),
      ]);
    });

    it('the monthly cap counts cloud costs too', async () => {
      const user = newUser();
      await plans.assign('admin-1', user, { monthlyCapEur: 0.2 });
      expect(await ledger.canCover(user, [hold(), hold(), hold(), hold()])).toBe(true); // 4 × €0.045 = €0.18
      const today = new Date().toISOString().slice(0, 10);
      await db.cloudCharge.create({
        data: {
          userId: user,
          day: new Date(today),
          storageGibDays: 0,
          egressGib: 0.2,
          computeSeconds: 0,
          storageMicros: 0,
          egressMicros: 50_000,
          computeMicros: 0,
          priceMicros: 50_000,
          fxRate: 0.9,
          prices: {},
        },
      });
      expect(await ledger.canCover(user, [hold(), hold(), hold(), hold()])).toBe(false); // €0.05 cloud + €0.18 > €0.20
      expect(await ledger.canCover(user, [hold(), hold(), hold()])).toBe(true); // €0.05 + €0.135
      await expect(
        db.$transaction((tx) => ledger.reserve(tx, user, [hold(), hold(), hold(), hold()])),
      ).rejects.toMatchObject({ code: 'PAYMENT_REQUIRED' });
    });

    it('invoices cloud costs of earlier months once, one line per kind', async () => {
      const user = newUser();
      await plans.assign('admin-1', user, { monthlyCapEur: null });
      const charge = (day: string, storageMicros: number, computeMicros: number) =>
        db.cloudCharge.create({
          data: {
            userId: user,
            day: new Date(day),
            storageGibDays: 1,
            egressGib: 0,
            computeSeconds: 10,
            storageMicros,
            egressMicros: 0,
            computeMicros,
            priceMicros: storageMicros + computeMicros,
            fxRate: 0.9,
            prices: {},
          },
        });
      await charge('2026-11-29', 100_000, 1_000);
      await charge('2026-11-30', 100_000, 2_000);
      await charge('2026-12-01', 999_000, 0); // the new month: not on November's invoice
      const before = new Date('2026-12-01T00:00:00Z');
      expect(await plans.usersWithUninvoiced(before)).toContain(user);
      const expected = [
        {
          modelKey: 'cloud:storage',
          images: 0,
          totalMicros: 200_000,
          cloud: { kind: 'storage', days: 2 },
        },
        {
          modelKey: 'cloud:compute',
          images: 0,
          totalMicros: 3_000,
          cloud: { kind: 'compute', days: 2 },
        },
      ];
      expect(await plans.pending(user, before)).toEqual(expected);
      const invoiceId = newId();
      expect(await db.$transaction((tx) => plans.claim(tx, user, before, invoiceId))).toEqual(
        expected,
      );
      expect(await plans.invoiceLines(invoiceId)).toEqual(expected);
      expect(await plans.pending(user, before)).toEqual([]); // claimed once
      expect(await db.cloudCharge.count({ where: { userId: user, invoiceId: null } })).toBe(1);
    });
  });

  /** Far-future months, so these default rates never touch the months other tests run in. */
  describe('platform fees', () => {
    const at = (iso: string) => () => new Date(iso);
    const feesAt = (iso: string) => new PlatformFees({ db, now: at(iso) });

    it('a change applies from next month only, never to a running month', async () => {
      const user = newUser();
      await plans.assign('admin-1', user, { monthlyCapEur: null });

      // March 2031: setting €10 makes April's rate; March has none (€0) and books nothing.
      await feesAt('2031-03-15T10:00:00Z').setNextRate('admin-1', 'default', 10);
      expect(await feesAt('2031-03-15T10:00:00Z').bookDue()).toBe(0);
      expect((await feesAt('2031-03-15T10:00:00Z').termsFor([user])).get(user)).toEqual({ currentEur: 0, nextEur: 10, customNext: false });

      // 1 April: booked once, the full month (the plan started long before).
      expect(await feesAt('2031-04-01T00:30:00Z').bookDue()).toBeGreaterThanOrEqual(1);
      const april = await db.platformFee.findUniqueOrThrow({ where: { userId_month: { userId: user, month: '2031-04' } } });
      expect(april).toMatchObject({ rateCents: 1000, days: 30, daysInMonth: 30, priceMicros: 10_000_000, invoiceId: null });

      // A change in April is May's: April's fee stays as booked.
      await feesAt('2031-04-10T09:00:00Z').setNextRate('admin-1', 'default', 20);
      await feesAt('2031-04-10T09:00:00Z').setNextRate('admin-1', 'default', 15); // same month: replaces May's
      await feesAt('2031-04-10T09:00:00Z').bookDue();
      expect((await db.platformFee.findUniqueOrThrow({ where: { id: april.id } })).priceMicros).toBe(10_000_000);
      expect((await feesAt('2031-04-10T09:00:00Z').termsFor([user])).get(user)).toEqual({ currentEur: 10, nextEur: 15, customNext: false });
      expect(await db.platformFeeRate.count({ where: { scope: 'default', effectiveMonth: '2031-05' } })).toBe(1);
    });

    it("a customer's own amount goes before the default; empty = back to the default", async () => {
      const user = newUser();
      await plans.assign('admin-1', user, { monthlyCapEur: null });
      await feesAt('2031-06-05T00:00:00Z').setNextRate('admin-1', 'default', 12);
      await feesAt('2031-06-05T00:00:00Z').setNextRate('admin-1', user, 4.5);
      expect((await feesAt('2031-06-20T00:00:00Z').termsFor([user])).get(user)).toEqual({ currentEur: 15, nextEur: 4.5, customNext: true }); // June: May's default (€15)
      await feesAt('2031-07-01T00:00:00Z').bookDue();
      expect((await db.platformFee.findUniqueOrThrow({ where: { userId_month: { userId: user, month: '2031-07' } } })).priceMicros).toBe(4_500_000);

      await feesAt('2031-07-08T00:00:00Z').setNextRate('admin-1', user, null);
      expect((await feesAt('2031-07-08T00:00:00Z').termsFor([user])).get(user)).toEqual({ currentEur: 4.5, nextEur: 12, customNext: false });
    });

    it('a plan that starts during the month pays the remaining days', async () => {
      const user = newUser();
      await plans.assign('admin-1', user, { monthlyCapEur: null });
      await db.customPlan.update({ where: { userId: user }, data: { createdAt: new Date('2031-09-11T15:00:00Z') } });
      await feesAt('2031-08-20T00:00:00Z').setNextRate('admin-1', 'default', 30);
      await feesAt('2031-09-11T16:00:00Z').bookDue();
      // 11–30 September = 20 of 30 days of €30.
      expect(await db.platformFee.findUniqueOrThrow({ where: { userId_month: { userId: user, month: '2031-09' } } })).toMatchObject({ days: 20, daysInMonth: 30, priceMicros: 20_000_000 });
    });

    it('counts toward the monthly cap and shows on the usage summary', async () => {
      const user = newUser();
      await plans.assign('admin-1', user, { monthlyCapEur: 0.2 });
      const month = new Date().toISOString().slice(0, 7);
      await db.platformFee.create({ data: { userId: user, month, rateCents: 5, days: 31, daysInMonth: 31, priceMicros: 50_000 } });
      expect(await ledger.canCover(user, [hold(), hold(), hold(), hold()])).toBe(false); // €0.05 fee + €0.18 > €0.20
      expect(await ledger.canCover(user, [hold(), hold(), hold()])).toBe(true);
      expect((await plans.usage(user)).platformEur).toBe(0.05);
      expect(await plans.forUsers([user])).toEqual([expect.objectContaining({ monthSpentEur: 0.05 })]);
    });

    it("invoices an earlier month's fee once, as its own line", async () => {
      const user = newUser();
      await plans.assign('admin-1', user, { monthlyCapEur: null });
      await db.platformFee.create({ data: { userId: user, month: '2026-11', rateCents: 800, days: 30, daysInMonth: 30, priceMicros: 8_000_000 } });
      await db.platformFee.create({ data: { userId: user, month: '2026-12', rateCents: 800, days: 31, daysInMonth: 31, priceMicros: 8_000_000 } });
      const before = new Date('2026-12-01T00:00:00Z');
      expect(await plans.usersWithUninvoiced(before)).toContain(user);
      const expected = [{ modelKey: 'platform:2026-11', images: 0, totalMicros: 8_000_000, platform: { month: '2026-11' } }];
      expect(await plans.pending(user, before)).toEqual(expected);
      const invoiceId = newId();
      expect(await db.$transaction((tx) => plans.claim(tx, user, before, invoiceId))).toEqual(expected);
      expect(await plans.invoiceLines(invoiceId)).toEqual(expected);
      expect(await plans.pending(user, before)).toEqual([]);
    });

    it('suggests last month’s fixed costs per active user; without billing data only a message', async () => {
      const billOf = (groups: CloudBillGroupDto[], configured = true): CloudBillStats => ({
        exportConfigured: () => configured,
        month: async (m) => (m === '2031-10' ? groups : []),
        activeUsers: async () => 4,
        workerMs: async () => 1_000_000_000, // 1,000,000 s × $0.000022 × 0.9 = €19.80
      });
      const admin = (bill: CloudBillStats) =>
        new PlatformFees({ db, bill, prices: { current: async () => DEFAULT_CLOUD_PRICES }, fxRate: 0.9, now: at('2031-11-02T00:00:00Z') }).admin();

      const full = await admin(
        billOf([
          { group: 'worker', costEur: 40, services: ['Cloud Run'] },
          { group: 'database', costEur: 25, services: ['Cloud SQL'] },
          { group: 'api', costEur: 9, services: ['Cloud Run'] }, // variable: charged per use
          { group: 'storage', costEur: 3, services: ['Cloud Storage'] },
        ]),
      );
      expect(full).toMatchObject({ month: '2031-11', nextMonth: '2031-12' });
      expect(full.suggestion).toEqual({
        month: '2031-10',
        exportConfigured: true,
        groups: [
          { group: 'worker', costEur: 40, services: ['Cloud Run'] },
          { group: 'database', costEur: 25, services: ['Cloud SQL'] },
        ],
        workerJobsEur: 19.8,
        fixedEur: 45.2,
        activeUsers: 4,
        perUserEur: 11.3,
      });

      // A month without billing data: no amount, only the note (the export exists, data doesn't).
      expect((await admin(billOf([]))).suggestion).toMatchObject({ exportConfigured: true, fixedEur: null, perUserEur: null, groups: [] });
      // No export configured at all.
      expect((await admin(billOf([], false))).suggestion).toMatchObject({ exportConfigured: false, fixedEur: null, perUserEur: null });
    });

    it('the month view: cloud days, platform fee, cap and held images; null for credit users', async () => {
      const user = newUser();
      await plans.assign('admin-1', user, { monthlyCapEur: 40 });
      await db.cloudCharge.create({
        data: { userId: user, day: new Date('2031-03-09'), storageGibDays: 0.4, egressGib: 1.2, computeSeconds: 2100, storageMicros: 7_400, egressMicros: 140_000, computeMicros: 50_000, priceMicros: 197_400, fxRate: 0.9, prices: {} },
      });
      await db.cloudCharge.create({
        data: { userId: user, day: new Date('2031-04-01'), storageGibDays: 9, egressGib: 0, computeSeconds: 0, storageMicros: 1, egressMicros: 0, computeMicros: 0, priceMicros: 1, fxRate: 0.9, prices: {} },
      });
      await db.platformFee.create({ data: { userId: user, month: '2031-03', rateCents: 1250, days: 31, daysInMonth: 31, priceMicros: 12_500_000 } });

      expect(await plans.monthCosts(user, '2031-03')).toEqual({
        cloud: [{ day: '2031-03-09', storageGibDays: 0.4, egressGib: 1.2, computeSeconds: 2100, storageMicros: 7_400, egressMicros: 140_000, computeMicros: 50_000 }],
        platform: { priceMicros: 12_500_000, days: 31, daysInMonth: 31 },
        monthlyCapEur: 40,
        heldMicros: 0,
      });
      expect(await plans.monthCosts(newUser(), '2031-03')).toBeNull();
    });

    it('booked cloud charges and platform fee per customer for a month (admin check)', async () => {
      const [withFee, cloudOnly] = [newUser(), newUser()];
      const charge = (userId: string, day: string, priceMicros: number) =>
        db.cloudCharge.create({
          data: { userId, day: new Date(day), storageGibDays: 1, egressGib: 0, computeSeconds: 0, storageMicros: priceMicros, egressMicros: 0, computeMicros: 0, priceMicros, fxRate: 0.9, prices: {} },
        });
      await charge(withFee, '2031-10-01', 100_000);
      await charge(withFee, '2031-10-31', 50_000);
      await charge(withFee, '2031-11-01', 999); // next month
      await charge(cloudOnly, '2031-10-15', 7_000);
      await db.platformFee.create({ data: { userId: withFee, month: '2031-10', rateCents: 1000, days: 31, daysInMonth: 31, priceMicros: 10_000_000 } });

      const rows = (await plans.cloudChargedForMonth('2031-10')).filter((r) => r.userId === withFee || r.userId === cloudOnly);
      expect(rows.sort((x, y) => x.cloudMicros - y.cloudMicros)).toEqual([
        { userId: cloudOnly, cloudMicros: 7_000, platformMicros: 0 },
        { userId: withFee, cloudMicros: 150_000, platformMicros: 10_000_000 },
      ]);
    });
  });
});
