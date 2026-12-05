import { z } from 'zod';
import type { DbClient } from '@ellie/db';
import type { BillingGateway } from '../domain/billing-events';
import seed from '../seed/plans.json';

const SeedPlans = z.array(
  z.object({
    key: z.string().regex(/^[a-z0-9-]+$/),
    name: z.string().min(1),
    description: z.string(),
    priceCents: z.number().int().positive(),
    currency: z.string().length(3),
    monthlyCredits: z.number().int().positive(),
    sortOrder: z.number().int(),
  }),
);

export const loadSeedPlans = () => SeedPlans.parse(seed);

/** Inserts missing plans; never overwrites prices or credits edited later. */
export async function seedPlans(db: DbClient): Promise<{ created: number }> {
  const { count } = await db.billingPlan.createMany({ data: loadSeedPlans(), skipDuplicates: true });
  return { created: count };
}

/** Creates/links Stripe prices for every enabled plan and configures the Customer Portal (idempotent). */
export async function syncPlansWithStripe(db: DbClient, gateway: BillingGateway): Promise<Record<string, string>> {
  const plans = await db.billingPlan.findMany({ where: { enabled: true }, orderBy: { sortOrder: 'asc' } });
  const prices = await gateway.syncPrices(plans);
  for (const [key, priceId] of Object.entries(prices)) {
    await db.billingPlan.update({ where: { key }, data: { stripePriceId: priceId } });
  }
  await configurePortal(db, gateway);
  return prices;
}

/** Portal plan switching offers the current price of every enabled plan, in plan order. */
export async function configurePortal(db: DbClient, gateway: BillingGateway): Promise<void> {
  const plans = await db.billingPlan.findMany({ where: { enabled: true, stripePriceId: { not: null } }, orderBy: { sortOrder: 'asc' }, select: { stripePriceId: true } });
  if (plans.length > 0) await gateway.configurePortal(plans.map((p) => p.stripePriceId!));
}
