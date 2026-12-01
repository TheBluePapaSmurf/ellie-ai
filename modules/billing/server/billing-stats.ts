import type { DbClient } from '@ellie/db';
import type { BillingStats, SubscriptionCount } from '../contracts';

export class PrismaBillingStats implements BillingStats {
  constructor(private readonly db: DbClient) {}

  async subscriptions(): Promise<SubscriptionCount[]> {
    const rows = await this.db.billingSubscription.groupBy({ by: ['planKey', 'status'], _count: { _all: true } });
    return rows.map((r) => ({ planKey: r.planKey, status: r.status, count: r._count._all }));
  }

  async mrr(): Promise<{ currency: string; cents: number }[]> {
    return this.db.$queryRaw<{ currency: string; cents: number }[]>`
      SELECT p.currency, COALESCE(SUM(p.price_cents), 0)::int AS cents
      FROM billing_subscriptions s JOIN billing_plans p ON p.key = s.plan_key
      WHERE s.status IN ('active', 'trialing')
      GROUP BY p.currency`;
  }
}
