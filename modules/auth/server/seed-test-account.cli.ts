import { authEnv, baseEnv, databaseEnv, loadEnv } from '@ellie/config';
import { createPrismaClient } from '@ellie/db';
import { z } from 'zod';
import { createAuth } from './auth.factory';
import { seedTestAccount } from './seed-test-account';

/**
 * `pnpm seed` — creates the local test accounts. Credentials come from .env
 * (TEST_ACCOUNT_EMAIL / TEST_ACCOUNT_PASSWORD), never from code. Refuses to run in production.
 */
const env = loadEnv(
  baseEnv
    .extend(databaseEnv.shape)
    .extend(authEnv.shape)
    .extend({
      TEST_ACCOUNT_EMAIL: z.email().default('test@ellie.local'),
      TEST_ACCOUNT_PASSWORD: z.string().min(8),
    }),
);

async function main() {
  if (env.NODE_ENV === 'production') throw new Error('Refusing to seed test accounts in production');
  const db = createPrismaClient(env.DATABASE_URL, { poolSize: 2 });
  const auth = createAuth({
    db,
    secret: env.AUTH_SECRET,
    baseURL: env.APP_URL,
    trustedOrigins: [env.APP_URL],
    production: false,
  });
  try {
    const result = await seedTestAccount(auth, db, {
      name: 'Test User',
      email: env.TEST_ACCOUNT_EMAIL,
      password: env.TEST_ACCOUNT_PASSWORD,
      role: 'admin',
    });
    console.warn(`[seed] test account ${env.TEST_ACCOUNT_EMAIL}: ${result}`);
  } finally {
    await db.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
