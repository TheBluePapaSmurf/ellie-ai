import 'reflect-metadata';
import { Redis } from 'ioredis';
import { createProviderRegistry } from '@ellie/ai-providers';
import { createPrismaClient } from '@ellie/db';
import { PrismaCreditLedger } from '@ellie/mod-credits/server';
import { GENERATION_TOPIC } from '@ellie/mod-generation/contracts';
import { GenerationEventPublisher, GenerationProcessor, JobViews } from '@ellie/mod-generation/server';
import { PrismaMediaAssetReader, PrismaMediaAssetWriter } from '@ellie/mod-media/server';
import { ModelRegistry } from '@ellie/mod-models/server';
import { createLogger } from '@ellie/observability';
import {
  GracefulShutdown,
  OutboxRelay,
  QueueName,
  RedisCache,
  createQueue,
  createWorker,
  redisConnection,
} from '@ellie/queue';
import { CachedUrlSigner, GcsStorage } from '@ellie/storage';
import { loadWorkerEnv } from './env';
import { startHealthServer } from './health-server';

/**
 * Composition root for background processing: wires module server code to infrastructure.
 * Shutdown order (reverse of registration): stop intake → finish active jobs → close connections.
 */
async function main() {
  const env = loadWorkerEnv();
  const logger = createLogger({ service: 'worker', level: env.LOG_LEVEL, pretty: env.NODE_ENV === 'development' });
  const shutdown = new GracefulShutdown(logger);

  // --- infrastructure ---
  const db = createPrismaClient(env.DATABASE_URL, { poolSize: 10 });
  shutdown.register('database', () => db.$disconnect());
  const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 3 });
  shutdown.register('redis', () => redis.quit());
  const connection = redisConnection(env.REDIS_URL);
  const storage = new GcsStorage({ bucket: env.GCS_BUCKET, projectId: env.GCS_PROJECT_ID, emulatorHost: env.GCS_EMULATOR_HOST });
  const urls = new CachedUrlSigner(storage, new RedisCache(redis));
  const providers = createProviderRegistry({
    fake: env.AI_FAKE_PROVIDERS,
    openaiApiKey: env.OPENAI_API_KEY,
    openaiProject: env.OPENAI_PROJECT_ID,
    googleApiKey: env.GOOGLE_AI_API_KEY,
  });
  logger.info({ fakeProviders: env.AI_FAKE_PROVIDERS }, 'AI providers configured');

  // --- module services ---
  const processor = new GenerationProcessor({
    db,
    ledger: new PrismaCreditLedger(db),
    media: new PrismaMediaAssetWriter(db, storage),
    models: new ModelRegistry(db),
    providers,
    storage,
    events: new GenerationEventPublisher(redis),
    views: new JobViews(db, new PrismaMediaAssetReader(db), urls),
    logger: logger.child({ component: 'generation' }),
  });

  const health = await startHealthServer(env.PORT, () => !shutdown.isShuttingDown);
  shutdown.register('health-server', () => new Promise((resolve) => health.close(resolve)));

  // --- queues ---
  const generationQueue = createQueue(QueueName.Generation, connection);
  shutdown.register('generation-queue', () => generationQueue.close());

  const generationWorker = createWorker<{ itemId: string }>(
    QueueName.Generation,
    async (job) => processor.process(job.data.itemId),
    { connection, concurrency: env.GENERATION_CONCURRENCY },
  );
  generationWorker.on('failed', (job, error) => logger.error({ jobId: job?.id, err: error }, 'generation job crashed'));

  const relay = new OutboxRelay(db, new Map([[GENERATION_TOPIC, generationQueue]]), logger.child({ component: 'outbox' }));
  relay.start();

  const reconciler = setInterval(() => {
    processor
      .reconcileStuckItems()
      .then((count) => count > 0 && logger.warn({ count }, 'recovered stuck generation items'))
      .catch((error: unknown) => logger.error({ err: error }, 'reconcile failed'));
  }, 60_000);

  // Registered last → closed first.
  shutdown.register('reconciler', async () => clearInterval(reconciler));
  shutdown.register('outbox-relay', () => relay.stop());
  shutdown.register('generation-worker', () => generationWorker.close());

  shutdown.listen();
  logger.info({ port: env.PORT, concurrency: env.GENERATION_CONCURRENCY }, 'worker started');
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
