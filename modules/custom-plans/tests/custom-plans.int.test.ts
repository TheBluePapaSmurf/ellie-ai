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
  const flare = { key: 'flare', displayName: 'GPT Image 2.5 Flare', params: { costPerImageUsd: 0.05 } } as unknown as ModelSpec;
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
    await expect(plans.assign('admin-1', `test-unknown-${newId()}`, { marginPct: 0, monthlyCapEur: null })).rejects.toBeInstanceOf(NotFoundError);

    expect(await plans.assign('admin-1', user, { marginPct: 2.5, monthlyCapEur: 250 })).toMatchObject({ userId: user, marginPct: 2.5, monthlyCapEur: 250, monthSpentEur: 0 });
    expect(await db.customPlan.findUnique({ where: { userId: user } })).toMatchObject({ marginBps: 250, monthlyCapCents: 25_000, assignedBy: 'admin-1' });
    expect(await plans.assign('admin-2', user, { marginPct: 0, monthlyCapEur: null })).toMatchObject({ marginPct: 0, monthlyCapEur: null });
    expect((await ledger.balance(user)).funding).toBe('custom');

    await plans.remove(user);
    expect(await plans.forUsers([user])).toEqual([]);
    expect((await ledger.balance(user)).funding).toBe('credits');
  });

  it('tells the listener about an assignment and lists each admin’s members', async () => {
    const calls: [string, string][] = [];
    const admin = `test-admin-${newId()}`;
    const told = new CustomPlanService({
      db,
      models,
      users: directory,
      fxRate: 0.9,
      listener: {
        onAssigned: async (userId, adminId) => {
          calls.push([userId, adminId]);
          if (calls.length === 2) throw new Error('listener down');
        },
      },
      onListenerError: () => undefined,
    });
    const [first, second] = [newUser(), newUser()];
    await told.assign(admin, first, { marginPct: 0, monthlyCapEur: null });
    // A failing listener never undoes the assignment.
    await expect(told.assign(admin, second, { marginPct: 0, monthlyCapEur: null })).resolves.toMatchObject({ userId: second });
    expect(calls).toEqual([
      [first, admin],
      [second, admin],
    ]);
    expect((await told.membersOf(admin)).sort()).toEqual([first, second].sort());
    expect(await told.libraryAdmins()).toContain(admin);
  });

  it('routes holds: credits for credit users, usage charges for custom-plan users (balance untouched)', async () => {
    const creditUser = newUser();
    const customUser = newUser();
    await plans.assign('admin-1', customUser, { marginPct: 0, monthlyCapEur: null });

    const a = hold();
    const b = hold();
    await db.$transaction((tx) => ledger.reserve(tx, creditUser, [a]));
    await db.$transaction((tx) => ledger.reserve(tx, customUser, [b]));
    expect(await ledger.balance(creditUser)).toMatchObject({ reserved: 20, funding: 'credits' });
    expect(await ledger.balance(customUser)).toMatchObject({ balance: 100, reserved: 0, funding: 'custom' });

    expect(await db.$transaction((tx) => ledger.capture(tx, b.referenceId))).toBe(true);
    expect(await db.$transaction((tx) => ledger.capture(tx, b.referenceId))).toBe(false); // exactly once
    expect(await db.$transaction((tx) => ledger.capture(tx, a.referenceId))).toBe(true);
    expect(await ledger.balance(creditUser)).toMatchObject({ balance: 80, reserved: 0 });
    expect(await db.usageCharge.findUniqueOrThrow({ where: { id: b.referenceId } })).toMatchObject({ status: 'captured', priceMicros: 47_250 });

    // Removing the plan doesn't strand a running image: it settles as usage.
    const c = hold();
    await db.$transaction((tx) => ledger.reserve(tx, customUser, [c]));
    await plans.remove(customUser);
    expect(await db.$transaction((tx) => ledger.releaseMany(tx, [c.referenceId]))).toBe(1);
    expect((await db.usageCharge.findUniqueOrThrow({ where: { id: c.referenceId } })).status).toBe('released');
  });

  it('shows the user this month’s usage, the cap and the price per image', async () => {
    const user = newUser();
    await plans.assign('admin-1', user, { marginPct: 0, monthlyCapEur: 10 });
    const done = hold();
    const running = hold();
    await db.$transaction((tx) => ledger.reserve(tx, user, [done, running]));
    await db.$transaction((tx) => ledger.capture(tx, done.referenceId));

    expect(await plans.usage(user)).toMatchObject({
      active: true,
      marginPct: 0,
      monthlyCapEur: 10,
      spentEur: 0.05,
      heldEur: 0.05,
      images: 1,
      byModel: [{ modelKey: 'flare', displayName: 'GPT Image 2.5 Flare', images: 1, eur: 0.05 }],
    });
    // Models without a cost price aren't offered on a custom plan.
    const { prices } = await plans.usage(user);
    expect(prices.map((p) => p.modelKey)).toEqual(['flare']);
    expect(prices[0]!.directEur).toBeCloseTo(0.04725, 3);
    expect(prices[0]!.batchEur).toBeCloseTo(0.023625, 3);
    expect(await plans.forUsers([user])).toEqual([expect.objectContaining({ monthSpentEur: 0.09 })]);
  });

  it('canCover checks the monthly cap (and refuses models without a cost price)', async () => {
    const user = newUser();
    await plans.assign('admin-1', user, { marginPct: 0, monthlyCapEur: 0.1 });
    expect(await ledger.canCover(user, [hold(), hold()])).toBe(true); // €0.0945
    expect(await ledger.canCover(user, [hold(), hold(), hold()])).toBe(false);
    expect(await ledger.canCover(user, [hold(null)])).toBe(false);
    const credits = newUser();
    expect(await ledger.canCover(credits, [hold(), hold(), hold(), hold(), hold()])).toBe(true); // 100 credits
    expect(await ledger.canCover(credits, Array.from({ length: 6 }, () => hold()))).toBe(false);
  });
});
