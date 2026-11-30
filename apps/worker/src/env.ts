import { z } from 'zod';
import { aiEnv, baseEnv, databaseEnv, loadEnv, redisEnv, storageEnv } from '@ellie/config';

const workerEnvSchema = baseEnv
  .extend(databaseEnv.shape)
  .extend(redisEnv.shape)
  .extend(storageEnv.shape)
  .extend(aiEnv.shape)
  .extend({
    /** Cloud Run requires every service to listen on $PORT; the worker serves health checks only. */
    PORT: z.coerce.number().int().positive().default(4100),
  });

export type WorkerEnv = ReturnType<typeof loadWorkerEnv>;
export const loadWorkerEnv = () => loadEnv(workerEnvSchema);
