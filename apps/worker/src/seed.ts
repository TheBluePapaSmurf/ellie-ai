import { z } from 'zod';
import { authEnv, baseEnv, databaseEnv, loadEnv, storageEnv } from '@ellie/config';
import { createPrismaClient } from '@ellie/db';
import { createAuth, seedTestAccount } from '@ellie/mod-auth/server';
import { seedPlans } from '@ellie/mod-billing/server';
import { seedModels } from '@ellie/mod-models/server';
import { seedPresetPreviews, seedPromptPresets } from '@ellie/mod-prompt-library/server';
import { seedTemplatePreviews } from '@ellie/mod-templates/server';
import { GcsStorage } from '@ellie/storage';

/**
 * `pnpm db:seed` — one composition root for all seeds. Reference data (models, prompt presets)
 * is inserted idempotently and never overwrites admin edits; the test account is local-only.
 */
const env = loadEnv(
  baseEnv
    .extend(databaseEnv.shape)
    .extend(authEnv.shape)
    .extend(storageEnv.shape)
    .extend({
      TEST_ACCOUNT_EMAIL: z.email().default('test@ellie.local'),
      TEST_ACCOUNT_PASSWORD: z.string().min(8).optional(),
      /** Comma-separated: these (already registered) users become admins. Used in production. */
      ADMIN_EMAILS: z.string().optional(),
    }),
);

async function main() {
  const db = createPrismaClient(env.DATABASE_URL, { poolSize: 2 });
  try {
    const models = await seedModels(db);
    console.warn(`[seed] models: ${models.created} created, ${models.existing} already present`);

    const plans = await seedPlans(db);
    console.warn(`[seed] billing plans: ${plans.created} created`);

    const presets = await seedPromptPresets(db);
    console.warn(`[seed] prompt presets: ${presets.created} created of ${presets.total}`);

    const storage = new GcsStorage({ bucket: env.GCS_BUCKET, projectId: env.GCS_PROJECT_ID, emulatorHost: env.GCS_EMULATOR_HOST });
    const previews = await seedPresetPreviews(db, storage);
    console.warn(`[seed] preset previews: ${previews.uploaded} uploaded, ${previews.linked} preset versions linked`);
    console.warn(`[seed] template previews: ${(await seedTemplatePreviews(storage)).uploaded} uploaded`);

    if (env.NODE_ENV !== 'production' && env.TEST_ACCOUNT_PASSWORD) {
      const auth = createAuth({
        db,
        secret: env.AUTH_SECRET,
        baseURL: env.APP_URL,
        trustedOrigins: [env.APP_URL],
        production: false,
      });
      const result = await seedTestAccount(auth, db, {
        name: 'Test User',
        email: env.TEST_ACCOUNT_EMAIL,
        password: env.TEST_ACCOUNT_PASSWORD,
        role: 'admin',
      });
      console.warn(`[seed] test account ${env.TEST_ACCOUNT_EMAIL}: ${result}`);
    }
    const admins = (env.ADMIN_EMAILS ?? '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
    if (admins.length > 0) {
      const { count } = await db.user.updateMany({ where: { email: { in: admins } }, data: { role: 'admin' } });
      console.warn(`[seed] admins: ${count} of ${admins.length} listed users are registered and now admin`);
    }
  } finally {
    await db.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
