import 'reflect-metadata';
import { Redis } from 'ioredis';
import { FakeTextAdapter, GeminiTextAdapter, TextModelRegistry, createProviderRegistry } from '@ellie/ai-providers';
import { createPrismaClient } from '@ellie/db';
import { AvatarPortraitListener } from '@ellie/mod-avatars/server';
import { PrismaCreditLedger } from '@ellie/mod-credits/server';
import { EditorPurgeListener, EditorService } from '@ellie/mod-editor/server';
import { GENERATION_TOPIC } from '@ellie/mod-generation/contracts';
import { GenerationEventPublisher, GenerationProcessor, JobViews, TextModelFocusLocator } from '@ellie/mod-generation/server';
import { MEDIA_TOPIC, type MediaJob } from '@ellie/mod-media/contracts';
import { MediaExportProcessor, MediaPurgeProcessor, PrismaMediaAssetReader, PrismaMediaAssetWriter } from '@ellie/mod-media/server';
import { ModelRegistry } from '@ellie/mod-models/server';
import { FocusFinderV1, fakeTextModelAnswer } from '@ellie/mod-prompt-engine/server';
import { PromptLibrary } from '@ellie/mod-prompt-library/server';
import { createLogger } from '@ellie/observability';
import {
  GracefulShutdown,
  OutboxRelay,
  QueueName,
  RedisCache,
  RedisInvalidationBus,
  RedisLimiter,
  InvalidationTopic,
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
  // Text models (vision): measure where a carousel photo's focus is, so the copy goes around it.
  const textModels =
    env.AI_FAKE_PROVIDERS || !env.GOOGLE_AI_API_KEY
      ? new TextModelRegistry([], new FakeTextAdapter(fakeTextModelAnswer))
      : new TextModelRegistry([new GeminiTextAdapter({ apiKey: env.GOOGLE_AI_API_KEY })]);
  logger.info({ fakeProviders: env.AI_FAKE_PROVIDERS }, 'AI providers configured');

  // --- module services ---
  const mediaWriter = new PrismaMediaAssetWriter(db, storage, urls);
  const mediaReader = new PrismaMediaAssetReader(db);
  // Cached reference data; admin edits on any instance invalidate it here too.
  const models = new ModelRegistry(db);
  const presets = new PromptLibrary(db);
  const bus = new RedisInvalidationBus(redis, redis.duplicate());
  await bus.subscribe(InvalidationTopic.Models, () => models.invalidate());
  await bus.subscribe(InvalidationTopic.Presets, () => presets.invalidate());
  shutdown.register('invalidation-bus', () => bus.close());

  const editor = new EditorService({ db, assets: mediaReader, media: mediaWriter, storage, urls, presets });
  const exports = new MediaExportProcessor(db, storage, logger.child({ component: 'media-export' }));
  const purge = new MediaPurgeProcessor(db, storage, urls, [new EditorPurgeListener(db)], logger.child({ component: 'media-purge' }));
  const processor = new GenerationProcessor({
    db,
    ledger: new PrismaCreditLedger(db),
    media: mediaWriter,
    overlay: editor,
    focus: new TextModelFocusLocator({ models, textModels, finder: new FocusFinderV1(), logger: logger.child({ component: 'focus' }) }),
    limiter: new RedisLimiter(redis),
    listeners: [new AvatarPortraitListener(db)],
    perUserConcurrency: env.GENERATION_PER_USER_CONCURRENCY,
    models,
    providers,
    storage,
    events: new GenerationEventPublisher(redis),
    views: new JobViews(db, mediaReader, urls),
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

  const mediaQueue = createQueue(QueueName.Media, connection);
  shutdown.register('media-queue', () => mediaQueue.close());
  const mediaWorker = createWorker<MediaJob>(
    QueueName.Media,
    async ({ data }) =>
      data.type === 'purge'
        ? purge.process(data.userId, data.assetIds)
        : data.type === 'purge-objects'
          ? purge.purgeObjects(data.userId, data.keys, data.avatarAssetIds)
          : exports.process(data.exportId),
    { connection, concurrency: 2 },
  );

  const relay = new OutboxRelay(
    db,
    new Map([
      [GENERATION_TOPIC, generationQueue],
      [MEDIA_TOPIC, mediaQueue],
    ]),
    logger.child({ component: 'outbox' }),
  );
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
  shutdown.register('media-worker', () => mediaWorker.close());
  shutdown.register('generation-worker', () => generationWorker.close());

  shutdown.listen();
  logger.info({ port: env.PORT, concurrency: env.GENERATION_CONCURRENCY }, 'worker started');
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
