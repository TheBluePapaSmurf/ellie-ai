import 'reflect-metadata';
import { Redis } from 'ioredis';
import { FakeTextAdapter, OpenAITextAdapter, TextModelRegistry, createProviderRegistry } from '@ellie/ai-providers';
import { MeteredTextModels, PrismaAiCallLog, PrismaCostEstimator } from '@ellie/mod-ai-usage/server';
import { createPrismaClient } from '@ellie/db';
import { AvatarPortraitListener, PrismaAvatarSource } from '@ellie/mod-avatars/server';
import { PrismaUserDirectory } from '@ellie/mod-auth/server';
import { StripeGateway, UsageInvoicer } from '@ellie/mod-billing/server';
import { PrismaCreditLedger, PrismaCreditPricer } from '@ellie/mod-credits/server';
import { CloudCostBooker, CustomPlanService, PlatformFees, PrismaMeteredFunding } from '@ellie/mod-custom-plans/server';
import { DAILY_TOPIC, type DailyJob } from '@ellie/mod-daily/contracts';
import { DailyAccess, DailyCopy, DailyMaintenance, DailyRunner } from '@ellie/mod-daily/server';
import { EditorPurgeListener, EditorService, renderChatScreen } from '@ellie/mod-editor/server';
import { GENERATION_TOPIC, POST_BATCH_TOPIC } from '@ellie/mod-generation/contracts';
import {
  CarouselPlanning,
  EditorPostSlides,
  ChatPlanning,
  GenerationEventPublisher,
  GenerationProcessor,
  JobCreator,
  JobViews,
  PostBatchRunner,
  PostPlanning,
  TextModelFocusLocator,
  type PostBatchJob,
} from '@ellie/mod-generation/server';
import { MEDIA_TOPIC, type MediaJob } from '@ellie/mod-media/contracts';
import { MediaExportProcessor, MediaLibrary, MediaPurgeProcessor, PrismaMediaAssetReader, PrismaMediaAssetWriter } from '@ellie/mod-media/server';
import { ModelRegistry } from '@ellie/mod-models/server';
import { PRODUCTS_TOPIC, type ProductsJob } from '@ellie/mod-products/contracts';
import { PrismaProductLooks, PrismaProductNames, PrismaProductRepository, ShopImportRunner, ShopImportStore, ShopProductSync, ShowcaseCatalog, createPrismaProductPorts } from '@ellie/mod-products/server';
import { CarouselPlannerV2, ChatWriterV1, FocusFinderV1, PostCopywriterV1, PostPlannerV1, ProductLookWriterV1, ProductNamerV1, PromptEngine, fakeTextModelAnswer } from '@ellie/mod-prompt-engine/server';
import { PromptLibrary } from '@ellie/mod-prompt-library/server';
import { createShopConnections } from '@ellie/mod-shop-connections/server';
import { CustomTemplates } from '@ellie/mod-templates/server';
import { createLogger, measureWork } from '@ellie/observability';
import { BigQueryBillSource, CloudBillImporter, CloudUsageCollector, PrismaCloudPrices, PrismaCloudUsageStats, RedisCloudMeter } from '@ellie/mod-cloud-usage/server';
import type { Job } from 'bullmq';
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
  });
  // Cached reference data; admin edits on any instance invalidate it here too.
  const models = new ModelRegistry(db);
  // Every billed AI call is recorded with its cost (tokens × the model's rates).
  const aiCalls = new PrismaAiCallLog({ db, models, fxRate: env.USD_EUR_RATE, logger: logger.child({ component: 'ai-usage' }) });
  // Up-front cost of an image (recent average + headroom) for holds and cover checks.
  const aiCostEstimator = new PrismaCostEstimator(db, models);
  // Text models: carousel photo focus (vision) and Daily Drops (planning, captions).
  const textModels = new MeteredTextModels(
    env.AI_FAKE_PROVIDERS || !env.OPENAI_API_KEY
      ? new TextModelRegistry([], new FakeTextAdapter(fakeTextModelAnswer))
      : new TextModelRegistry([new OpenAITextAdapter({ apiKey: env.OPENAI_API_KEY, project: env.OPENAI_PROJECT_ID })]),
    aiCalls,
    logger.child({ component: 'ai-usage' }),
  );
  logger.info({ fakeProviders: env.AI_FAKE_PROVIDERS }, 'AI providers configured');

  // --- module services ---
  const mediaWriter = new PrismaMediaAssetWriter(db, storage, urls);
  const mediaReader = new PrismaMediaAssetReader(db);
  const presets = new PromptLibrary(db);
  const bus = new RedisInvalidationBus(redis, redis.duplicate());
  await bus.subscribe(InvalidationTopic.Models, () => models.invalidate());
  await bus.subscribe(InvalidationTopic.Presets, () => presets.invalidate());
  shutdown.register('invalidation-bus', () => bus.close());

  const editor = new EditorService({ db, assets: mediaReader, media: mediaWriter, storage, urls, presets });
  const exports = new MediaExportProcessor(db, storage, logger.child({ component: 'media-export' }));
  const purge = new MediaPurgeProcessor(db, storage, urls, [new EditorPurgeListener(db)], logger.child({ component: 'media-purge' }));
  // Custom-plan users are funded at cost (usage charges) instead of credits.
  const creditPricer = new PrismaCreditPricer(db, env.USD_EUR_RATE);
  const ledger = new PrismaCreditLedger(
    db,
    undefined,
    new PrismaMeteredFunding(db, env.USD_EUR_RATE, undefined, logger.child({ component: 'custom-plans' })),
    creditPricer,
    logger.child({ component: 'credits' }),
  );
  // Progress events carry the job's real cost (custom plans: what each image was billed).
  const views = new JobViews(db, mediaReader, urls, new CustomPlanService({ db, models, users: new PrismaUserDirectory(db), fxRate: env.USD_EUR_RATE }));
  // Post slides: the editor sets the copy and draws chat screens (no image model).
  const postSlides = new EditorPostSlides(editor, renderChatScreen);
  const processor = new GenerationProcessor({
    db,
    ledger,
    aiCalls,
    media: mediaWriter,
    overlay: editor,
    postOverlay: postSlides,
    postRenderer: postSlides,
    focus: new TextModelFocusLocator({ models, textModels, finder: new FocusFinderV1(), logger: logger.child({ component: 'focus' }) }),
    limiter: new RedisLimiter(redis),
    listeners: [new AvatarPortraitListener(db)],
    perUserConcurrency: env.GENERATION_PER_USER_CONCURRENCY,
    models,
    providers,
    storage,
    events: new GenerationEventPublisher(redis),
    views,
    logger: logger.child({ component: 'generation' }),
  });

  // Daily Drops: jobs are created by the same JobCreator the API uses (one creation path).
  const productPorts = createPrismaProductPorts(db);
  const avatarSource = new PrismaAvatarSource(db, mediaReader);
  // Short spoken names for long shop titles and the audience (images and copy); filled after imports and before a drop.
  const productNames = new PrismaProductNames({ db, models, textModels, namer: new ProductNamerV1(), logger: logger.child({ component: 'product-names' }) });
  // The user's own templates (Daily Drops with templateSource = custom).
  const customTemplates = new CustomTemplates(db, presets);
  const jobCreator = new JobCreator({
    db,
    ledger,
    models,
    products: productPorts.reader,
    presets,
    prompts: new PromptEngine(),
    views,
    assets: mediaReader,
    costs: aiCostEstimator,
    pricer: creditPricer,
    avatars: avatarSource,
    carouselPlanner: new CarouselPlanning(productPorts.reader, models, new CarouselPlannerV2(), textModels, storage, presets, avatarSource),
    chatPlanner: new ChatPlanning(productPorts.reader, models, new ChatWriterV1(), textModels, storage),
    postPlanner: new PostPlanning(db, productPorts.reader, models, new PostPlannerV1(), textModels, storage, presets, avatarSource, productNames),
    customTemplates,
  });
  const postBatches = new PostBatchRunner(db, jobCreator, logger.child({ component: 'post-batches' }));
  const dailyLogger = logger.child({ component: 'daily' });
  // Product looks: one photo + a written description per image instead of up to 4 photos (input tokens).
  const productLooks = new PrismaProductLooks({ db, storage, models, textModels, writer: new ProductLookWriterV1(), logger: logger.child({ component: 'product-looks' }) });
  const dailyRunner = new DailyRunner({
    db,
    catalog: productPorts.catalog,
    requester: jobCreator,
    jobs: jobCreator,
    ledger,
    models,
    costs: aiCostEstimator,
    pricer: creditPricer,
    copy: new DailyCopy({ models, textModels, writer: new PostCopywriterV1(), logger: dailyLogger }),
    names: productNames,
    looks: productLooks,
    templates: customTemplates,
    logger: dailyLogger,
  });
  // Drops only for admins and custom-plan customers (same rule as the API).
  const userDirectory = new PrismaUserDirectory(db);
  const dailyAccess = new DailyAccess({ users: userDirectory, plans: new CustomPlanService({ db, models, users: userDirectory, fxRate: env.USD_EUR_RATE }) });
  const dailyMaintenance = new DailyMaintenance({ db, jobs: jobCreator, retention: new MediaLibrary(db, storage, urls), access: dailyAccess, logger: dailyLogger });

  // TikTok Shop import: the seller's own shop through the same connection the API uses.
  const shopCatalog = createShopConnections(
    db,
    {
      appUrl: env.APP_URL,
      authSecret: env.AUTH_SECRET,
      production: env.NODE_ENV === 'production',
      tiktokShop:
        env.TIKTOK_SHOP_APP_KEY && env.TIKTOK_SHOP_APP_SECRET && env.TIKTOK_SHOP_SERVICE_ID
          ? { appKey: env.TIKTOK_SHOP_APP_KEY, appSecret: env.TIKTOK_SHOP_APP_SECRET, serviceId: env.TIKTOK_SHOP_SERVICE_ID }
          : undefined,
    },
    logger.child({ component: 'shop-connections' }),
  );
  const importLogger = logger.child({ component: 'shop-import' });
  const showcaseCatalog = new ShowcaseCatalog(db);
  const importSync = (catalog: typeof shopCatalog | ShowcaseCatalog) =>
    new ShopProductSync({ repo: new PrismaProductRepository(db), storage, catalog, logger: importLogger, forgetUrls: (keys) => urls.forget(keys) });
  const shopImports = new ShopImportRunner({
    store: new ShopImportStore(db),
    sources: {
      shop: { sync: importSync(shopCatalog), catalog: shopCatalog },
      showcase: { sync: importSync(showcaseCatalog), catalog: showcaseCatalog },
    },
    logger: importLogger,
    onFinished: async (userId) => {
      await productNames.ensure(userId);
      // Not awaited: one text-model call per new product would hold the import (and the drop waiting for it);
      // the Daily runner writes any that are still missing before its jobs.
      void productLooks.ensure(userId);
    },
  });

  const health = await startHealthServer(env.PORT, () => !shutdown.isShuttingDown);
  shutdown.register('health-server', () => new Promise((resolve) => health.close(resolve)));

  // --- queues ---
  const generationQueue = createQueue(QueueName.Generation, connection);
  shutdown.register('generation-queue', () => generationQueue.close());

  // Compute time per user (cloud-usage): every job's wall time goes to the user it worked for.
  const cloudMeter = new RedisCloudMeter(redis, logger.child({ component: 'cloud-usage' }));
  shutdown.register('cloud-meter', () => cloudMeter.close());
  const metered = <T>(handler: (job: Job<T>) => Promise<unknown>, userOf?: (data: T) => string | undefined) => async (job: Job<T>) => {
    await measureWork(
      () => handler(job),
      (userId, ms) => userId && cloudMeter.addCompute('worker', userId, ms),
      userOf?.(job.data) ?? null,
    );
  };

  const generationWorker = createWorker<{ itemId: string }>(
    QueueName.Generation,
    metered((job) => processor.process(job.data.itemId)),
    { connection, concurrency: env.GENERATION_CONCURRENCY },
  );
  generationWorker.on('failed', (job, error) => logger.error({ jobId: job?.id, err: error }, 'generation job crashed'));

  const mediaQueue = createQueue(QueueName.Media, connection);
  shutdown.register('media-queue', () => mediaQueue.close());
  const mediaWorker = createWorker<MediaJob>(
    QueueName.Media,
    metered(({ data }) =>
      data.type === 'purge'
        ? purge.process(data.userId, data.assetIds)
        : data.type === 'purge-objects'
          ? purge.purgeObjects(data.userId, data.keys, data.avatarAssetIds)
          : exports.process(data.exportId),
      (data) => ('userId' in data ? data.userId : undefined),
    ),
    { connection, concurrency: 2 },
  );

  const dailyQueue = createQueue(QueueName.Daily, connection);
  shutdown.register('daily-queue', () => dailyQueue.close());
  const dailyWorker = createWorker<DailyJob>(
    QueueName.Daily,
    metered(({ data }) => dailyRunner.run(data.userId, data.runDate, { manual: data.manual === true }), (data) => data.userId),
    // Planning + captions take a while (text models): a few drops at a time, with a longer lock.
    { connection, concurrency: 2, lockDuration: 5 * 60_000 },
  );
  dailyWorker.on('failed', (job, error) => logger.error({ jobId: job?.id, err: error }, 'daily drop failed'));

  const postsQueue = createQueue(QueueName.Posts, connection);
  shutdown.register('posts-queue', () => postsQueue.close());
  const postsWorker = createWorker<PostBatchJob>(
    QueueName.Posts,
    metered(({ data }) => postBatches.run(data.batchId)),
    // Posts are planned one after the other (10–40 s each): a long lock, two batches at a time.
    { connection, concurrency: 2, lockDuration: 10 * 60_000 },
  );
  postsWorker.on('failed', (job, error) => logger.error({ jobId: job?.id, err: error }, 'post batch failed'));

  const productsQueue = createQueue(QueueName.Products, connection);
  shutdown.register('products-queue', () => productsQueue.close());
  const productsWorker = createWorker<ProductsJob>(
    QueueName.Products,
    metered(async ({ data }) => {
      // The shared product library was removed (2026-12-07): leftover `library-sync` messages are dropped.
      if (data.type !== 'shop-import') return;
      await shopImports.run(data.importId);
    }),
    // A large shop takes minutes (photos per product): one job at a time per worker, long lock.
    { connection, concurrency: 1, lockDuration: 5 * 60_000 },
  );
  productsWorker.on('failed', (job, error) => logger.error({ jobId: job?.id, err: error }, 'products job crashed'));

  // Every 15 minutes: start due drops and delete drops older than 24 hours (both idempotent).
  const maintenanceQueue = createQueue(QueueName.Maintenance, connection);
  shutdown.register('maintenance-queue', () => maintenanceQueue.close());
  await maintenanceQueue.upsertJobScheduler('daily-tick', { every: 15 * 60_000 }, { name: 'daily-tick' });
  // Every 6 hours: invoice custom-plan usage of finished months (idempotent; retries pending invoices).
  await maintenanceQueue.upsertJobScheduler('usage-invoice', { every: 6 * 60 * 60_000 }, { name: 'usage-invoice' });
  // Hourly: cloud usage per user (compute time from Redis, storage snapshot, signed-URL egress from the usage logs).
  await maintenanceQueue.upsertJobScheduler('cloud-usage', { every: 60 * 60_000 }, { name: 'cloud-usage' });
  const cloudUsage = new CloudUsageCollector({
    db,
    redis,
    storage,
    usageLogs: env.GCS_USAGE_LOG_BUCKET
      ? {
          storage: new GcsStorage({ bucket: env.GCS_USAGE_LOG_BUCKET, projectId: env.GCS_PROJECT_ID, emulatorHost: env.GCS_EMULATOR_HOST }),
          prefix: env.GCS_USAGE_LOG_PREFIX ?? env.GCS_BUCKET,
        }
      : null,
    logger: logger.child({ component: 'cloud-usage' }),
  });
  // Custom plans: each finished day's cloud costs are booked once (after the collector ran).
  const cloudCosts = new CloudCostBooker({
    db,
    usage: new PrismaCloudUsageStats(db),
    prices: new PrismaCloudPrices(db),
    fxRate: env.USD_EUR_RATE,
    logger: logger.child({ component: 'cloud-costs' }),
  });
  // Custom plans: this month's platform fee, booked once per customer (from the month's first hour).
  const platformFees = new PlatformFees({ db, logger: logger.child({ component: 'platform-fees' }) });
  // The real Google Cloud bill per month (Billing export in BigQuery; none configured = skipped).
  const billTable = env.GCP_BILLING_EXPORT_TABLE;
  const billProject = env.GCS_PROJECT_ID ?? billTable?.split('.')[0];
  const cloudBill = new CloudBillImporter({
    db,
    redis,
    source: billTable && billProject ? new BigQueryBillSource(billTable, billProject) : null,
    usdEurRate: env.USD_EUR_RATE,
    logger: logger.child({ component: 'cloud-bill' }),
  });
  // The shared product library's hourly sync was removed: clear its scheduler from Redis.
  await maintenanceQueue.removeJobScheduler('library-sync');
  const users = new PrismaUserDirectory(db);
  const usageInvoicer = new UsageInvoicer({
    db,
    statements: new CustomPlanService({ db, models, users, fxRate: env.USD_EUR_RATE }),
    users,
    models,
    gateway: env.STRIPE_SECRET_KEY ? new StripeGateway(env.STRIPE_SECRET_KEY, undefined) : null,
    taxRateId: env.STRIPE_USAGE_TAX_RATE_ID ?? null,
    logger: logger.child({ component: 'usage-invoices' }),
  });
  const maintenanceWorker = createWorker(
    QueueName.Maintenance,
    async (job) => {
      if (job.name === 'usage-invoice') {
        await usageInvoicer.run();
        return;
      }
      if (job.name === 'cloud-usage') {
        await cloudUsage.run();
        await cloudCosts.bookDue();
        await platformFees.bookDue();
        await cloudBill.run();
        return;
      }
      if (job.name === 'library-sync') return; // removed feature: a job queued before the deploy
      await dailyMaintenance.startDue();
      await dailyMaintenance.sweepExpired();
    },
    { connection, concurrency: 1 },
  );
  maintenanceWorker.on('failed', (job, error) => logger.error({ jobId: job?.id, err: error }, 'maintenance tick failed'));

  const relay = new OutboxRelay(
    db,
    new Map([
      [GENERATION_TOPIC, generationQueue],
      [MEDIA_TOPIC, mediaQueue],
      [DAILY_TOPIC, dailyQueue],
      [PRODUCTS_TOPIC, productsQueue],
      [POST_BATCH_TOPIC, postsQueue],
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
  shutdown.register('maintenance-worker', () => maintenanceWorker.close());
  shutdown.register('daily-worker', () => dailyWorker.close());
  shutdown.register('products-worker', () => productsWorker.close());
  shutdown.register('posts-worker', () => postsWorker.close());
  shutdown.register('generation-worker', () => generationWorker.close());

  shutdown.listen();
  logger.info({ port: env.PORT, concurrency: env.GENERATION_CONCURRENCY }, 'worker started');
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
