import { z } from 'zod';
import { aiEnv, baseEnv, databaseEnv, loadEnv, redisEnv, storageEnv, stripeEnv, usagePricingEnv } from '@ellie/config';

const workerEnvSchema = baseEnv
  .extend(databaseEnv.shape)
  .extend(redisEnv.shape)
  .extend(storageEnv.shape)
  .extend(aiEnv.shape)
  .extend(stripeEnv.shape)
  .extend(usagePricingEnv.shape)
  .extend({
    /** Cloud Run requires every service to listen on $PORT; the worker serves health checks only. */
    PORT: z.coerce.number().int().positive().default(4100),
    /** Parallel generation items per worker instance (per-model limits apply on top). */
    GENERATION_CONCURRENCY: z.coerce.number().int().positive().default(8),
    /** Items of one user generating at once across all workers (fairness between users). */
    GENERATION_PER_USER_CONCURRENCY: z.coerce.number().int().positive().default(4),
  });

export type WorkerEnv = ReturnType<typeof loadWorkerEnv>;
export const loadWorkerEnv = () => loadEnv(workerEnvSchema);
