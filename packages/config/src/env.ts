import { z } from 'zod';

/**
 * Reusable env fragments. Each app composes only the fragments it needs, so the web app never
 * sees (or requires) server secrets, and a missing variable fails at boot instead of at runtime.
 */
const bool = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1');

export const baseEnv = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  APP_URL: z.url().default('http://localhost:3000'),
});

export const databaseEnv = z.object({
  DATABASE_URL: z.string().min(1),
});

export const redisEnv = z.object({
  REDIS_URL: z.string().min(1).default('redis://localhost:6379'),
});

export const storageEnv = z.object({
  GCS_BUCKET: z.string().min(1),
  GCS_PROJECT_ID: z.string().optional(),
  /** Set only for the local emulator (fake-gcs-server). Unset in production. */
  GCS_EMULATOR_HOST: z.url().optional(),
  /**
   * Bucket that receives the media bucket's usage logs (bucket access logging, infra/gcp/setup.sh).
   * Unset = egress per user isn't measured (local development).
   */
  GCS_USAGE_LOG_BUCKET: z.string().optional(),
  /** Object prefix of those logs (`--log-object-prefix`); default = the media bucket's name. */
  GCS_USAGE_LOG_PREFIX: z.string().optional(),
  /**
   * Cloud Billing export table in BigQuery (project.dataset.gcp_billing_export_v1_…). Unset = the
   * real bill isn't read: no platform-fee suggestion, no bill check (docs/DEPLOY.md).
   */
  GCP_BILLING_EXPORT_TABLE: z.string().optional(),
});

export const aiEnv = z.object({
  OPENAI_API_KEY: z.string().optional(),
  OPENAI_PROJECT_ID: z.string().optional(),
  /** Speech-to-text model for voice prompts (empty = the adapter's default). */
  OPENAI_TRANSCRIBE_MODEL: z.string().optional(),
  /** Forces the fake provider everywhere — no external calls, no costs. */
  AI_FAKE_PROVIDERS: bool.default(false),
});

export const authEnv = z.object({
  AUTH_SECRET: z.string().min(32, 'AUTH_SECRET must be at least 32 characters'),
});

export const stripeEnv = z.object({
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  /** Optional Stripe tax rate (e.g. 21% VAT) added to custom-plan usage invoices; usage prices are excl. VAT. */
  STRIPE_USAGE_TAX_RATE_ID: z.string().optional(),
});

/** Custom plans (pay-as-you-go at cost): provider prices are in USD, customers pay in EUR. */
export const usagePricingEnv = z.object({
  USD_EUR_RATE: z.coerce.number().positive().max(10).default(0.9),
});

/** TikTok Shop Partner Center app (shop connections). All three or none; none = demo in development, off in production. */
export const tiktokShopEnv = z.object({
  TIKTOK_SHOP_APP_KEY: z.string().optional(),
  TIKTOK_SHOP_APP_SECRET: z.string().optional(),
  TIKTOK_SHOP_SERVICE_ID: z.string().optional(),
});

export const httpEnv = z.object({
  PORT: z.coerce.number().int().positive().default(4000),
});

export class EnvValidationError extends Error {}

/** Parses `source` (defaults to process.env) against the schema; throws a readable error. */
export function loadEnv<S extends z.ZodType>(
  schema: S,
  source: Record<string, string | undefined> = process.env,
): z.infer<S> {
  const result = schema.safeParse(source);
  if (!result.success) {
    const issues = result.error.issues
      .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('\n');
    throw new EnvValidationError(`Invalid environment configuration:\n${issues}`);
  }
  return result.data;
}
