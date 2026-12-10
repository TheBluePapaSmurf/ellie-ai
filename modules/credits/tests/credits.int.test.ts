/** Integration tests (PostgreSQL, `pnpm test:int`): holds in credits, settled to the real token cost. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppError, newId } from '@ellie/core';
import { createPrismaClient, type DbClient } from '@ellie/db';
import { creditsForCost, type CreditHold, type CreditPricer, type CreditRates } from '../contracts';
import { PrismaCreditLedger } from '../server/prisma-credit-ledger';
import { PrismaCreditPricer } from '../server/credit-pricer';
import { PrismaCreditStats } from '../server/credit-stats';

const RUN = Boolean(process.env.RUN_DB_TESTS && process.env.DATABASE_URL);

describe.runIf(RUN)('credit ledger with token costs (PostgreSQL)', () => {
  let db: DbClient;
  let ledger: PrismaCreditLedger;
  const users: string[] = [];
  const warnings: unknown[] = [];
  // €0.081 per credit at 0.9 €/$: a $0.09 image is exactly 1 credit; its hold (+20%, $0.108) 1.2.
  let rates: CreditRates = { fxRate: 0.9, creditValueEur: 0.081 };
  const pricer: CreditPricer = { rates: async () => rates, creditsFor: async (usd) => (usd === null ? null : creditsForCost(usd, rates)) };

  const newUser = () => {
    const id = `test-${newId()}`;
    users.push(id);
    return id;
  };
  const hold = async (estimateUsd = 0.108): Promise<CreditHold> => ({
    referenceId: newId(),
    amount: (await pricer.creditsFor(estimateUsd))!,
    providerCostUsd: estimateUsd,
    modelKey: 'test-model',
  });
  const reserve = (user: string, h: CreditHold) => db.$transaction((tx) => ledger.reserve(tx, user, [h]));
  const capture = (h: CreditHold, providerCostUsd?: number) =>
    db.$transaction((tx) => ledger.capture(tx, h.referenceId, providerCostUsd === undefined ? undefined : { providerCostUsd }));

  beforeAll(() => {
    db = createPrismaClient(process.env.DATABASE_URL!, { poolSize: 2 });
    ledger = new PrismaCreditLedger(db, 50, null, pricer, { warn: (...args: unknown[]) => void warnings.push(args) });
  });

  afterAll(async () => {
    await db.creditTransaction.deleteMany({ where: { userId: { in: users } } });
    await db.creditReservation.deleteMany({ where: { userId: { in: users } } });
    await db.creditAccount.deleteMany({ where: { userId: { in: users } } });
    await db.$disconnect();
  });

  it('holds the estimate in tenths and remembers the rates it was priced at', async () => {
    const user = newUser();
    const h = await hold();
    expect(h.amount).toBe(1.2);
    await reserve(user, h);
    expect(await ledger.balance(user)).toMatchObject({ balance: 50, reserved: 1.2, available: 48.8 });
    expect(await db.creditReservation.findUniqueOrThrow({ where: { id: h.referenceId } })).toMatchObject({ amount: 12, fxRate: 0.9, creditValueEur: 0.081 });
  });

  it('real cost LOWER than the estimate: only the real cost is spent, the rest goes back', async () => {
    const user = newUser();
    const h = await hold();
    await reserve(user, h);
    expect(await capture(h, 0.09)).toEqual({ settled: true, credits: 1 });
    expect(await ledger.balance(user)).toMatchObject({ balance: 49, reserved: 0, available: 49 });
    expect(await capture(h, 0.09)).toEqual({ settled: false, credits: 0 }); // exactly once
    expect(await ledger.balance(user)).toMatchObject({ balance: 49, reserved: 0 });
    // The admin's margin view reads what was spent per user per UTC day.
    const spent = (await new PrismaCreditStats(db).spentByUserDay(new Date(Date.now() - 60_000))).filter((r) => r.userId === user);
    expect(spent).toEqual([{ userId: user, day: new Date().toISOString().slice(0, 10), credits: 1 }]);
  });

  it('real cost EQUAL to the hold: the hold is spent', async () => {
    const user = newUser();
    const h = await hold();
    await reserve(user, h);
    expect(await capture(h, 0.108)).toEqual({ settled: true, credits: 1.2 });
    expect(await ledger.balance(user)).toMatchObject({ balance: 48.8, reserved: 0 });
    expect(warnings).toHaveLength(0);
  });

  it('real cost HIGHER than the hold: never more than the hold, and the overrun is logged', async () => {
    const user = newUser();
    const h = await hold();
    await reserve(user, h);
    expect(await capture(h, 0.2)).toEqual({ settled: true, credits: 1.2 });
    expect(await ledger.balance(user)).toMatchObject({ balance: 48.8, reserved: 0 });
    expect(warnings).toHaveLength(1);
  });

  it('a capture without a known cost spends the hold; a release gives it all back', async () => {
    const user = newUser();
    const [a, b] = [await hold(), await hold()];
    await reserve(user, a);
    await reserve(user, b);
    expect(await capture(a)).toEqual({ settled: true, credits: 1.2 });
    expect(await db.$transaction((tx) => ledger.release(tx, b.referenceId))).toBe(true);
    expect(await ledger.balance(user)).toMatchObject({ balance: 48.8, reserved: 0 });
  });

  it('a hold keeps its own rates when the credit value changes before the capture', async () => {
    const user = newUser();
    const h = await hold();
    await reserve(user, h);
    rates = { fxRate: 0.9, creditValueEur: 0.0405 }; // credits now worth half
    try {
      expect(await capture(h, 0.09)).toEqual({ settled: true, credits: 1 });
    } finally {
      rates = { fxRate: 0.9, creditValueEur: 0.081 };
    }
  });

  it('refuses a hold the balance can’t cover, in credits', async () => {
    const user = newUser();
    const h = { ...(await hold()), amount: 50.1 };
    const error = await reserve(user, h).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ code: 'PAYMENT_REQUIRED', details: { needed: 50.1, available: 50 } });
  });

  it('grants and renewals are whole plan credits, stored as tenths', async () => {
    const user = newUser();
    await db.$transaction((tx) => ledger.renewSubscription(tx, user, 1900, `test-renew-${newId()}`, 'test'));
    expect(await ledger.balance(user)).toMatchObject({ balance: 1950, fromSubscription: 1900 });
    expect((await db.creditAccount.findUniqueOrThrow({ where: { userId: user } })).balance).toBe(19_500);
  });

  it('the admin’s credit value is stored and read back (cache cleared on change)', async () => {
    const real = new PrismaCreditPricer(db, 0.9);
    const before = await real.settings();
    try {
      await real.update('admin-test', 0.005);
      expect(await real.rates()).toEqual({ fxRate: 0.9, creditValueEur: 0.005 });
      expect(await real.creditsFor(0.041)).toBe(7.4);
    } finally {
      await real.update('admin-test', before.creditValueEur);
    }
  });
});
