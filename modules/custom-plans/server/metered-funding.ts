import { AppError, ValidationError } from '@ellie/core';
import type { DbClient, TxClient } from '@ellie/db';
import type { CaptureActual, CreditHold, MeteredFunding, TransactionHandle } from '@ellie/mod-credits/contracts';
import { microsToEur, monthStartUtc, usagePriceMicros } from '../contracts';
import { settledPriceMicros, withinCap } from '../domain/cap';
import type { Logger } from '@ellie/observability';

export class MonthlyCapReachedError extends AppError {
  constructor(capEur: number, usedEur: number) {
    super(
      'PAYMENT_REQUIRED',
      `This would go over your monthly limit of €${capEur.toFixed(2)} (€${usedEur.toFixed(2)} used this month). Ask us to raise it.`,
      { details: { reason: 'monthly_cap', capEur, usedEur } },
    );
  }
}

interface PlanRow {
  monthly_cap_cents: number | null;
}

/**
 * Funds the generations of custom-plan users: every hold becomes a usage charge at cost (price
 * snapshot at request time; re-priced at capture from the real provider cost when known), checked against the monthly cap under a row lock on the plan, so
 * parallel requests can't pass the cap together. Settlement uses `status = 'held'` as the guard,
 * like the credit ledger, so a charge is captured or released exactly once.
 */
export class PrismaMeteredFunding implements MeteredFunding {
  constructor(
    private readonly db: DbClient,
    private readonly fxRate: number,
    private readonly now: () => Date = () => new Date(),
    private readonly logger?: Pick<Logger, 'warn'>,
  ) {}

  async isMetered(userId: string): Promise<boolean> {
    return (await this.db.customPlan.count({ where: { userId } })) > 0;
  }

  async reserve(handle: TransactionHandle, userId: string, holds: CreditHold[]): Promise<boolean> {
    const tx = handle as TxClient;
    const [plan] = await tx.$queryRaw<PlanRow[]>`
      SELECT monthly_cap_cents FROM custom_plans WHERE user_id = ${userId} FOR UPDATE`;
    if (!plan) return false;

    const priced = this.price(holds);
    const added = priced.reduce((sum, c) => sum + c.priceMicros, 0);
    const used = await this.usedThisMonth(tx, userId);
    if (!withinCap(plan.monthly_cap_cents, used, added)) {
      throw new MonthlyCapReachedError((plan.monthly_cap_cents ?? 0) / 100, microsToEur(used));
    }
    await tx.usageCharge.createMany({
      data: priced.map((c) => ({
        id: c.referenceId,
        userId,
        modelKey: c.modelKey,
        providerCostMicroUsd: c.providerCostMicroUsd,
        priceMicros: c.priceMicros,
        fxRate: this.fxRate,
      })),
    });
    return true;
  }

  async settle(handle: TransactionHandle, referenceId: string, to: 'captured' | 'released', actual?: CaptureActual): Promise<'settled' | 'already' | 'none'> {
    const tx = handle as TxClient;
    const cost = actual?.providerCostUsd;
    if (to === 'captured' && cost !== undefined && Number.isFinite(cost) && cost >= 0) {
      // Billed at what the provider really charged (tokens), at the rate of the hold, and
      // never more than was held: the customer never pays more than the estimate shown up front.
      const [held] = await tx.$queryRaw<{ fx_rate: number; price_micros: number; user_id: string }[]>`
        SELECT fx_rate, price_micros, user_id FROM usage_charges WHERE id = ${referenceId}::uuid AND status = 'held' FOR UPDATE`;
      if (held) {
        const actualMicros = usagePriceMicros(cost, { fxRate: held.fx_rate });
        const priceMicros = settledPriceMicros(held.price_micros, actualMicros);
        if (actualMicros > held.price_micros) {
          this.logger?.warn(
            { referenceId, userId: held.user_id, heldMicros: held.price_micros, actualMicros, overMicros: actualMicros - held.price_micros },
            'usage charge capped at the hold (real cost was higher than the estimate)',
          );
        }
        await tx.$executeRaw`
          UPDATE usage_charges SET status = 'captured', settled_at = now(),
            provider_cost_micro_usd = ${Math.round(cost * 1_000_000)}, price_micros = ${priceMicros}
          WHERE id = ${referenceId}::uuid AND status = 'held'`;
        return 'settled';
      }
    }
    // One round trip: the CTE updates, the outer select still sees whether the row exists.
    const [row] = await tx.$queryRaw<{ settled: number; present: number }[]>`
      WITH updated AS (
        UPDATE usage_charges SET status = ${to}, settled_at = now()
        WHERE id = ${referenceId}::uuid AND status = 'held'
        RETURNING id
      )
      SELECT (SELECT count(*) FROM updated)::int AS settled,
             (SELECT count(*) FROM usage_charges WHERE id = ${referenceId}::uuid)::int AS present`;
    if (!row || row.present === 0) return 'none';
    return row.settled > 0 ? 'settled' : 'already';
  }

  async releaseMany(handle: TransactionHandle, referenceIds: readonly string[]): Promise<{ owned: string[]; released: number }> {
    const tx = handle as TxClient;
    if (referenceIds.length === 0) return { owned: [], released: 0 };
    const ids = [...referenceIds];
    const owned = await tx.$queryRaw<{ id: string }[]>`SELECT id::text AS id FROM usage_charges WHERE id = ANY(${ids}::uuid[])`;
    if (owned.length === 0) return { owned: [], released: 0 };
    const released = await tx.$executeRaw`
      UPDATE usage_charges SET status = 'released', settled_at = now()
      WHERE id = ANY(${ids}::uuid[]) AND status = 'held'`;
    return { owned: owned.map((r) => r.id), released };
  }

  async canCover(userId: string, holds: CreditHold[]): Promise<boolean | null> {
    const plan = await this.db.customPlan.findUnique({ where: { userId }, select: { monthlyCapCents: true } });
    if (!plan) return null;
    if (holds.some((h) => h.providerCostUsd === null)) return false;
    const added = this.price(holds).reduce((sum, c) => sum + c.priceMicros, 0);
    return withinCap(plan.monthlyCapCents, await this.usedThisMonth(this.db, userId), added);
  }

  private price(holds: CreditHold[]) {
    return holds.map((h) => {
      if (h.providerCostUsd === null) {
        throw new ValidationError('This model has no cost price yet, so it can’t be used on your custom plan. Choose another model.');
      }
      return {
        referenceId: h.referenceId,
        modelKey: h.modelKey,
        providerCostMicroUsd: Math.round(h.providerCostUsd * 1_000_000),
        priceMicros: usagePriceMicros(h.providerCostUsd, { fxRate: this.fxRate }),
      };
    });
  }

  /** Captured + held this UTC month (held items count: they'll most likely be billed) + booked cloud costs + the platform fee. */
  private async usedThisMonth(client: TxClient | DbClient, userId: string): Promise<number> {
    const since = monthStartUtc(this.now());
    const [images, cloud, platform] = await Promise.all([
      client.usageCharge.aggregate({
        where: { userId, status: { in: ['held', 'captured'] }, createdAt: { gte: since } },
        _sum: { priceMicros: true },
      }),
      client.cloudCharge.aggregate({
        where: { userId, day: { gte: since } },
        _sum: { priceMicros: true },
      }),
      client.platformFee.aggregate({
        where: { userId, month: since.toISOString().slice(0, 7) },
        _sum: { priceMicros: true },
      }),
    ]);
    return (images._sum.priceMicros ?? 0) + (cloud._sum.priceMicros ?? 0) + (platform._sum.priceMicros ?? 0);
  }
}
