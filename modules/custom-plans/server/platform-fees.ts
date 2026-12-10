import type { DbClient } from '@ellie/db';
import { FIXED_BILL_GROUPS, fixedCostsEur, workerJobsEur, type CloudBillStats, type CloudPriceSource } from '@ellie/mod-cloud-usage/contracts';
import type { Logger } from '@ellie/observability';
import type { AdminPlatformFeeDto, PlatformFeeTermsDto } from '../contracts';
import { DEFAULT_SCOPE, addMonths, feeForMonth, monthOf, rateFor, suggestedFeeEur, type FeeRateRow } from '../domain/platform-fee';

const round2 = (eur: number): number => Math.round(eur * 100) / 100;

export interface PlatformFeesDeps {
  db: DbClient;
  logger?: Pick<Logger, 'info'>;
  /** For the suggestion (admin only). */
  bill?: CloudBillStats;
  prices?: CloudPriceSource;
  fxRate?: number;
  now?: () => Date;
}

/**
 * Platform fees: rates (admins write NEXT month's only, so a running month never changes), the
 * monthly booking per custom-plan customer, and the suggestion from last month's bill.
 */
export class PlatformFees {
  constructor(private readonly deps: PlatformFeesDeps) {}

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  private rates(scopes?: readonly string[]): Promise<FeeRateRow[]> {
    return this.deps.db.platformFeeRate.findMany({
      where: scopes ? { scope: { in: [DEFAULT_SCOPE, ...scopes] } } : {},
      select: { scope: true, effectiveMonth: true, amountCents: true },
    });
  }

  /** Sets the default (scope 'default') or a customer's rate for next month; null = back to the default. */
  async setNextRate(adminId: string, scope: string, amountEur: number | null): Promise<void> {
    if (scope === DEFAULT_SCOPE && amountEur === null) throw new Error('The default fee needs an amount');
    const effectiveMonth = addMonths(monthOf(this.now()), 1);
    const amountCents = amountEur === null ? null : Math.round(amountEur * 100);
    await this.deps.db.platformFeeRate.upsert({
      where: { scope_effectiveMonth: { scope, effectiveMonth } },
      create: { scope, effectiveMonth, amountCents, createdBy: adminId },
      update: { amountCents, createdBy: adminId },
    });
  }

  /** This month's and next month's rate per customer. */
  async termsFor(userIds: readonly string[]): Promise<Map<string, PlatformFeeTermsDto>> {
    const rates = await this.rates(userIds);
    const month = monthOf(this.now());
    const next = addMonths(month, 1);
    return new Map(
      userIds.map((id) => {
        const current = rateFor(rates, id, month);
        const upcoming = rateFor(rates, id, next);
        return [id, { currentEur: current.cents / 100, nextEur: upcoming.cents / 100, customNext: upcoming.custom }];
      }),
    );
  }

  /**
   * Books this month's fee for every custom-plan customer that has none yet (once: unique user +
   * month). Prorated when the plan started this month; €0 rates book nothing.
   */
  async bookDue(): Promise<number> {
    const { db } = this.deps;
    const month = monthOf(this.now());
    const plans = await db.customPlan.findMany({ select: { userId: true, createdAt: true } });
    if (plans.length === 0) return 0;
    const booked = new Set((await db.platformFee.findMany({ where: { month }, select: { userId: true } })).map((r) => r.userId));
    const open = plans.filter((p) => !booked.has(p.userId));
    if (open.length === 0) return 0;
    const rates = await this.rates(open.map((p) => p.userId));
    const data = open.flatMap((p) => {
      const rate = rateFor(rates, p.userId, month).cents;
      if (rate <= 0) return [];
      return [{ userId: p.userId, month, rateCents: rate, ...feeForMonth(rate, month, p.createdAt) }];
    });
    if (data.length === 0) return 0;
    const { count } = await db.platformFee.createMany({ data, skipDuplicates: true });
    if (count > 0) this.deps.logger?.info({ month, booked: count }, 'platform fees booked');
    return count;
  }

  /** Default rates and last month's suggestion (Admin → Plans). */
  async admin(): Promise<AdminPlatformFeeDto> {
    const month = monthOf(this.now());
    const nextMonth = addMonths(month, 1);
    const lastMonth = addMonths(month, -1);
    const rates = await this.rates([]);
    const { bill, prices, fxRate } = this.deps;
    const [groups, activeUsers, workerMs, unitPrices] = await Promise.all([
      bill ? bill.month(lastMonth) : [],
      bill ? bill.activeUsers(lastMonth) : 0,
      bill ? bill.workerMs(lastMonth) : 0,
      prices?.current(),
    ]);
    const jobsEur = unitPrices ? workerJobsEur(workerMs, unitPrices, fxRate ?? 1) : 0;
    const fixedEur = groups.length > 0 ? fixedCostsEur(groups, jobsEur) : null;
    const perUser = fixedEur === null ? null : suggestedFeeEur(fixedEur, activeUsers);
    return {
      month,
      nextMonth,
      currentEur: rateFor(rates, DEFAULT_SCOPE, month).cents / 100,
      nextEur: rateFor(rates, DEFAULT_SCOPE, nextMonth).cents / 100,
      suggestion: {
        month: lastMonth,
        exportConfigured: bill?.exportConfigured() ?? false,
        groups: groups.filter((g) => FIXED_BILL_GROUPS.includes(g.group)).map((g) => ({ ...g, costEur: round2(g.costEur) })),
        workerJobsEur: round2(jobsEur),
        fixedEur: fixedEur === null ? null : round2(fixedEur),
        activeUsers,
        perUserEur: perUser,
      },
    };
  }
}
