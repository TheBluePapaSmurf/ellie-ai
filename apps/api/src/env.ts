import {
  aiEnv,
  authEnv,
  baseEnv,
  databaseEnv,
  httpEnv,
  loadEnv,
  redisEnv,
  storageEnv,
  stripeEnv,
  tiktokShopEnv,
} from '@ellie/config';

const apiEnvSchema = baseEnv
  .extend(httpEnv.shape)
  .extend(databaseEnv.shape)
  .extend(redisEnv.shape)
  .extend(storageEnv.shape)
  .extend(aiEnv.shape)
  .extend(authEnv.shape)
  .extend(stripeEnv.shape)
  .extend(tiktokShopEnv.shape);

export type ApiEnv = ReturnType<typeof loadApiEnv>;
export const loadApiEnv = () => loadEnv(apiEnvSchema);
