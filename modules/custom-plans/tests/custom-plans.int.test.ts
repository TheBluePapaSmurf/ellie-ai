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
    find: async (id) => (known.has(id) ? { id, name: 'Seller', email: 'seller@example.test', role: 'user', createdAt: new Date().toISOString() } : null),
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
    expect(await db.usageCharge.findUniqueOrThrow({ where: { id: b.referenceId } })).toMatchObject({ status: 'captured', priceMicros: 47_250 });

    // Captured with the real provider cost (from tokens): billed at that cost + 5%, at the hold's rate.
    const d = hold();
    await db.$transaction((tx) => ledger.reserve(tx, customUser, [d]));
    expect((await db.$transaction((tx) => ledger.capture(tx, d.referenceId, { providerCostUsd: 0.02 }))).settled).toBe(true);
    expect((await db.$transaction((tx) => ledger.capture(tx, d.referenceId, { providerCostUsd: 0.02 }))).settled).toBe(false);
    expect(await db.usageCharge.findUniqueOrThrow({ where: { id: d.referenceId } })).toMatchObject({ status: 'captured', providerCostMicroUsd: 20_000, priceMicros: 18_900 });

    // Equal to the hold: the hold's price. Higher than the hold: never more than the hold (logged).
    const e = hold();
    await db.$transaction((tx) => ledger.reserve(tx, customUser, [e]));
    await db.$transaction((tx) => ledger.capture(tx, e.referenceId, { providerCostUsd: 0.05 }));
    expect(await db.usageCharge.findUniqueOrThrow({ where: { id: e.referenceId } })).toMatchObject({ providerCostMicroUsd: 50_000, priceMicros: 47_250 });
    const f = hold();
    await db.$transaction((tx) => ledger.reserve(tx, customUser, [f]));
    await db.$transaction((tx) => ledger.capture(tx, f.referenceId, { providerCostUsd: 0.08 }));
    expect(await db.usageCharge.findUniqueOrThrow({ where: { id: f.referenceId } })).toMatchObject({ status: 'captured', providerCostMicroUsd: 80_000, priceMicros: 47_250 });

    // A charge finished before the margin was dropped keeps its price and margin (history).
    const old = await db.usageCharge.create({
      data: { id: newId(), userId: customUser, modelKey: 'flare', providerCostMicroUsd: 50_000, priceMicros: 51_975, fxRate: 0.9, marginBps: 1000, status: 'captured', createdAt: new Date('2026-12-08T10:00:00Z') },
    });
    const g = hold();
    await db.$transaction((tx) => ledger.reserve(tx, customUser, [g]));
    expect(await db.usageCharge.findUniqueOrThrow({ where: { id: g.referenceId } })).toMatchObject({ marginBps: 0, priceMicros: 47_250 });
    await db.$transaction((tx) => ledger.capture(tx, g.referenceId, { providerCostUsd: 0.05 }));
    expect(await db.usageCharge.findUniqueOrThrow({ where: { id: old.id } })).toMatchObject({ priceMicros: 51_975, marginBps: 1000, status: 'captured' });

    // The admin's overcharge check reads captured charges from a day on (held ones aren't billed yet).
    const mine = (await plans.capturedSince(new Date('2026-12-08T00:00:00Z'))).filter((r) => r.userId === customUser);
    expect(mine.find((r) => r.itemId === old.id)).toEqual({ itemId: old.id, userId: customUser, modelKey: 'flare', priceMicros: 51_975, fxRate: 0.9, marginBps: 1000 });
    expect(mine.map((r) => r.itemId)).toEqual(expect.arrayContaining([b.referenceId, d.referenceId, g.referenceId]));
    expect((await plans.capturedSince(new Date('2099-01-01T00:00:00Z'))).filter((r) => r.userId === customUser)).toEqual([]);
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
      spentEur: 0.05,
      heldEur: 0.05,
      images: 1,
      byModel: [{ modelKey: 'flare', displayName: 'GPT Image 2.5 Flare', images: 1, eur: 0.05 }],
    });
    // Models without a cost price aren't offered on a custom plan.
    const { prices } = await plans.usage(user);
    expect(prices.map((p) => p.modelKey)).toEqual(['flare']);
    // About a typical image + 20% headroom (no estimator here: the typical call).
    expect(prices[0]!.directEur).toBeCloseTo(0.0567, 4);
    expect(prices[0]!.batchEur).toBeCloseTo(0.0284, 4); // 0.02835, shown to 4 decimals
    expect(await plans.forUsers([user])).toEqual([expect.objectContaining({ monthSpentEur: 0.09 })]);
  });

  it('canCover checks the monthly cap (and refuses models without a cost price)', async () => {
    const user = newUser();
    await plans.assign('admin-1', user, { monthlyCapEur: 0.1 });
    expect(await ledger.canCover(user, [hold(), hold()])).toBe(true); // €0.0945
    expect(await ledger.canCover(user, [hold(), hold(), hold()])).toBe(false);
    expect(await ledger.canCover(user, [hold(null)])).toBe(false);
    const credits = newUser();
    expect(await ledger.canCover(credits, [hold(), hold(), hold(), hold(), hold()])).toBe(true); // 100 credits
    expect(await ledger.canCover(credits, Array.from({ length: 6 }, () => hold()))).toBe(false);
  });
});
