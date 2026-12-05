import { z } from 'zod';
import { baseEnv, databaseEnv, loadEnv } from '@ellie/config';
import { createPrismaClient } from '@ellie/db';
import { StripeGateway, syncPlansWithStripe } from '@ellie/mod-billing/server';

/**
 * `pnpm billing:sync` — creates (or finds) a monthly Stripe price for every enabled plan and stores
 * the price ids. Safe to run repeatedly; run it once per environment and after changing a price.
 */
const env = loadEnv(baseEnv.extend(databaseEnv.shape).extend({ STRIPE_SECRET_KEY: z.string().regex(/^(sk|rk)_/, 'Set STRIPE_SECRET_KEY (sk_test_… or a restricted rk_… key) in .env first')}));

async function main() {
  const db = createPrismaClient(env.DATABASE_URL, { poolSize: 1 });
  try {
    const prices = await syncPlansWithStripe(db, new StripeGateway(env.STRIPE_SECRET_KEY, undefined));
    for (const [plan, price] of Object.entries(prices)) console.warn(`[billing] ${plan} → ${price}`);
  } finally {
    await db.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
