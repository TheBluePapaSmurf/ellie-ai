import type { DbClient } from '@ellie/db';
import type { CloudPriceSource, CloudUsageStats } from '@ellie/mod-cloud-usage/contracts';
import type { Logger } from '@ellie/observability';
import { bookableDays, priceCloudDay } from '../domain/cloud';

export interface CloudCostBookerDeps {
  db: DbClient;
  usage: CloudUsageStats;
  prices: CloudPriceSource;
  fxRate: number;
  logger: Pick<Logger, 'info' | 'warn'>;
  now?: () => Date;
}

/**
 * Books each finished UTC day's cloud costs for custom-plan customers (worker, hourly, after the
 * cloud-usage collector). A day is booked once (unique user + day) and never changed afterwards,
 * at the unit prices of the moment it's booked. Users without a custom plan are never booked.
 */
export class CloudCostBooker {
  constructor(private readonly deps: CloudCostBookerDeps) {}

  async bookDue(): Promise<number> {
    let booked = 0;
    for (const day of bookableDays(this.deps.now?.() ?? new Date()))
      booked += await this.bookDay(day);
    return booked;
  }

  async bookDay(day: string): Promise<number> {
    const { db } = this.deps;
    const dayEnd = new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000);
    const plans = await db.customPlan.findMany({
      where: { createdAt: { lt: dayEnd } },
      select: { userId: true },
    });
    if (plans.length === 0) return 0;
    const booked = new Set(
      (
        await db.cloudCharge.findMany({
          where: { day: new Date(day), userId: { in: plans.map((p) => p.userId) } },
          select: { userId: true },
        })
      ).map((r) => r.userId),
    );
    const open = plans.map((p) => p.userId).filter((id) => !booked.has(id));
    if (open.length === 0) return 0;
    const [usage, prices] = await Promise.all([
      this.deps.usage.forDay(day, open),
      this.deps.prices.current(),
    ]);
    const charges = usage
      .map((u) => priceCloudDay(u, prices, this.deps.fxRate))
      .filter((c) => c.priceMicros > 0);
    if (charges.length === 0) return 0;
    const { count } = await db.cloudCharge.createMany({
      data: charges.map((c) => ({
        ...c,
        day: new Date(c.day),
        fxRate: this.deps.fxRate,
        prices: { ...prices },
      })),
      skipDuplicates: true,
    });
    if (count > 0) this.deps.logger.info({ day, booked: count }, 'cloud costs booked');
    return count;
  }
}
