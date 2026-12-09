import type { DbClient } from '@ellie/db';
import { planNetEur, type BillingStats, type SubscriptionCount, type SubscriptionStatus } from '../contracts';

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

  async subscriptionsOf(userIds: readonly string[]): Promise<{ userId: string; planKey: string | null; status: SubscriptionStatus }[]> {
    if (userIds.length === 0) return [];
    const rows = await this.db.billingSubscription.findMany({ where: { userId: { in: [...userIds] } }, select: { userId: true, planKey: true, status: true } });
    return rows.map((r) => ({ ...r, status: r.status as SubscriptionStatus }));
  }

  async netEurPerCredit(userIds: readonly string[]): Promise<Map<string, number>> {
    if (userIds.length === 0) return new Map();
    const rows = await this.db.$queryRaw<{ user_id: string; price_cents: number; monthly_credits: number }[]>`
      SELECT s.user_id, p.price_cents, p.monthly_credits
      FROM billing_subscriptions s JOIN billing_plans p ON p.key = s.plan_key
      WHERE s.user_id = ANY(${[...userIds]}) AND s.status IN ('active', 'trialing', 'past_due') AND p.monthly_credits > 0`;
    return new Map(rows.map((r) => [r.user_id, planNetEur(r.price_cents) / r.monthly_credits]));
  }
}
