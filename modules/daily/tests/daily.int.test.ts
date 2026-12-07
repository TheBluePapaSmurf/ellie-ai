/**
 * Integration test (PostgreSQL, `pnpm test:int`): a Daily Drop is planned, its jobs go through
 * the regular generation pipeline as `daily` assets (not in the library), captions are written,
 * a second run for the same day does nothing, and after 24 hours everything is deleted.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeImageAdapter, FakeTextAdapter, ProviderAdapterRegistry, TextModelRegistry, solidPng } from '@ellie/ai-providers';
import { InMemoryCache, newId } from '@ellie/core';
import { createPrismaClient, type DbClient } from '@ellie/db';
import { PrismaCreditLedger } from '@ellie/mod-credits/server';
import { PrismaMeteredFunding } from '@ellie/mod-custom-plans/server';
import { CarouselPlanningService, ChatPlanningService, GenerationService } from '@ellie/mod-generation/api';
import { GenerationProcessor, JobViews } from '@ellie/mod-generation/server';
import { MediaLibrary, PrismaMediaAssetReader, PrismaMediaAssetWriter } from '@ellie/mod-media/server';
import type { ModelSource, ModelSpec } from '@ellie/mod-models/contracts';
import { loadSeedModels } from '@ellie/mod-models/server';
import type { CatalogProduct, ProductCatalog, ProductReader } from '@ellie/mod-products/contracts';
import { fakeTextModelAnswer } from '@ellie/mod-prompt-engine/api';
import { CarouselPlannerV1, ChatWriterV1, PostCopywriterV1, PromptEngine } from '@ellie/mod-prompt-engine/server';
import { loadSeedPresets } from '@ellie/mod-prompt-library/server';
import { createLogger } from '@ellie/observability';
import { InMemoryLimiter } from '@ellie/queue';
import { CachedUrlSigner, InMemoryStorage } from '@ellie/storage';
import { DailyService } from '../api/daily.service';
import { DAILY_LIFETIME_MS } from '../contracts';
import { DailyCopy, DailyMaintenance, DailyRunner } from '../server';

const RUN = Boolean(process.env.RUN_DB_TESTS && process.env.DATABASE_URL);

describe.runIf(RUN)('daily drops (PostgreSQL)', () => {
  let db: DbClient;
  const storage = new InMemoryStorage();
  const user = `test-${newId()}`;
  const poorUser = `test-${newId()}`;
  /** Custom plan (pay per use) without any credits, and one whose monthly cap is almost used up. */
  const customUser = `test-${newId()}`;
  const cappedUser = `test-${newId()}`;
  const extensionUser = `test-${newId()}`;
  const seeds = loadSeedModels();
  const model = seeds.find((m) => m.key === 'google-gemini-3-1-flash-image')! as ModelSpec;
  const textModel = seeds.find((m) => m.capabilities.includes('text'))! as ModelSpec;
  const catalog: CatalogProduct[] = Array.from({ length: 6 }, (_, i) => ({
    id: newId(),
    name: `Product ${i}`,
    brand: 'Lumi',
    spokenName: `Product ${i}`,
    spokenBrand: 'Lumi',
    description: null,
    favorite: i === 0,
    priceCents: i % 2 ? 1995 : null,
    tiktokProductId: null,
  }));
  let now = new Date('2026-12-06T08:00:00Z');

  let runner: DailyRunner;
  let maintenance: DailyMaintenance;
  let processor: GenerationProcessor;
  let library: MediaLibrary;

  beforeAll(async () => {
    db = createPrismaClient(process.env.DATABASE_URL!, { poolSize: 2 });
    await storage.putObject('refs/p.png', solidPng(64, 64, [10, 20, 30]), { contentType: 'image/png' });
    const presets = loadSeedPresets();
    const urls = new CachedUrlSigner(storage, new InMemoryCache());
    const reader = new PrismaMediaAssetReader(db);
    const ledger = new PrismaCreditLedger(db, 500, new PrismaMeteredFunding(db, 0.9));
    const models: ModelSource = {
      get: async (key) => (key === model.key ? model : textModel),
      list: async (o) => (o?.capability === 'text' ? [textModel] : [model]),
    };
    const products: ProductReader = {
      getForGeneration: async (_u, id) => {
        const p = catalog.find((c) => c.id === id);
        return p ? { ...p, brandStyle: null, images: [{ id: 'img-1', storageKey: 'refs/p.png', contentType: 'image/png' }] } : null;
      },
    };
    const productCatalog: ProductCatalog = { listForDaily: async () => catalog };
    const textModels = new TextModelRegistry([], new FakeTextAdapter(fakeTextModelAnswer));
    const views = new JobViews(db, reader, urls);
    const planner = new CarouselPlanningService(products, models, new CarouselPlannerV1(), textModels, storage, { all: async () => presets });
    const chats = new ChatPlanningService(products, models, new ChatWriterV1(), textModels, storage);
    const generation = new GenerationService(db, ledger, models, products, { all: async () => presets }, new PromptEngine(), views, reader, undefined, planner, chats);
    const logger = createLogger({ service: 'test', level: 'silent' });
    library = new MediaLibrary(db, storage, urls);
    runner = new DailyRunner({
      db,
      catalog: productCatalog,
      requester: generation,
      jobs: generation,
      ledger,
      models,
      copy: new DailyCopy({ models, textModels, writer: new PostCopywriterV1(), logger }),
      logger,
      now: () => now,
    });
    maintenance = new DailyMaintenance({ db, jobs: generation, retention: library, access: { allowedUsers: async (ids) => new Set(ids) }, logger, now: () => now });
    const registry = new ProviderAdapterRegistry();
    registry.register(Object.assign(Object.create(FakeImageAdapter.prototype), new FakeImageAdapter(), { provider: 'google' }));
    processor = new GenerationProcessor({
      db,
      ledger,
      media: new PrismaMediaAssetWriter(db, storage, urls),
      models,
      providers: registry,
      storage,
      events: { publish: async () => undefined } as never,
      views,
      logger,
      limiter: new InMemoryLimiter(),
      listeners: [],
    });

    const schedule = { enabled: true, productCount: 4, runHour: 7, timezone: 'Europe/Amsterdam', modelKey: model.key, language: 'nl', templates: ['product-only', 'whatsapp-chat', 'product-carousel'] };
    await db.dailySchedule.create({ data: { userId: user, ...schedule } });
    await db.dailySchedule.create({ data: { userId: poorUser, ...schedule } });
    for (const id of [customUser, cappedUser]) await db.dailySchedule.create({ data: { userId: id, ...schedule } });
    // Run hour 0: the extension's start is always past "Ready from" (the API uses the real clock).
    await db.dailySchedule.create({ data: { userId: extensionUser, ...schedule, runHour: 0, startBy: 'extension' } });
    await db.customPlan.create({ data: { userId: customUser, assignedBy: 'test-admin' } });
    await db.customPlan.create({ data: { userId: cappedUser, monthlyCapCents: 1, assignedBy: 'test-admin' } });
    await db.dailyPin.create({ data: { id: newId(), userId: user, productId: catalog[5]!.id, offer: { price: { kind: 'percent', percent: 20 } } } });
  });

  afterAll(async () => {
    const users = [user, poorUser, customUser, cappedUser, extensionUser];
    const items = await db.generationItem.findMany({ where: { userId: { in: users } }, select: { id: true } });
    await db.$executeRaw`DELETE FROM outbox_events WHERE payload->>'itemId' = ANY(${items.map((i) => i.id)}) OR payload->>'userId' = ANY(${users})`;
    await db.dailyRun.deleteMany({ where: { userId: { in: users } } });
    await db.dailyPin.deleteMany({ where: { userId: { in: users } } });
    await db.dailySchedule.deleteMany({ where: { userId: { in: users } } });
    await db.mediaAsset.deleteMany({ where: { userId: { in: users } } });
    await db.generationJob.deleteMany({ where: { userId: { in: users } } });
    await db.creditTransaction.deleteMany({ where: { userId: { in: users } } });
    await db.creditReservation.deleteMany({ where: { userId: { in: users } } });
    await db.creditAccount.deleteMany({ where: { userId: { in: users } } });
    await db.usageCharge.deleteMany({ where: { userId: { in: users } } });
    await db.customPlan.deleteMany({ where: { userId: { in: users } } });
    await db.$disconnect();
  });

  it('queues a due schedule once', async () => {
    expect(await maintenance.startDue()).toBeGreaterThanOrEqual(1);
    const schedule = await db.dailySchedule.findUniqueOrThrow({ where: { userId: user } });
    expect(schedule.lastRunDate).toBe('2026-12-06');
    await maintenance.startDue();
    expect(await db.$queryRaw<{ n: bigint }[]>`SELECT count(*)::bigint AS n FROM outbox_events WHERE payload->>'userId' = ${user} AND topic = 'daily'`).toEqual([{ n: 1n }]);
  });

  it('leaves an extension-started schedule to the extension, which starts the day once', async () => {
    await maintenance.startDue();
    expect((await db.dailySchedule.findUniqueOrThrow({ where: { userId: extensionUser } })).lastRunDate).toBeNull();
    const service = new DailyService(db, {} as never, {} as never, {} as never, {} as never, runner, library);
    expect((await service.extensionStatus(extensionUser)).state).toBe('due');
    const first = await service.startFromExtension(extensionUser);
    expect(first.state).toBe('started');
    expect(await service.startFromExtension(extensionUser)).toEqual({ state: 'already', runDate: first.runDate, runHour: 0 });
    expect(await db.$queryRaw<{ n: bigint }[]>`SELECT count(*)::bigint AS n FROM outbox_events WHERE payload->>'userId' = ${extensionUser} AND topic = 'daily'`).toEqual([{ n: 1n }]);
    expect(await service.startFromExtension(`test-${newId()}`)).toEqual({ state: 'not-set-up', runDate: null });
  });

  it('makes the extension wait until the schedule’s run hour', async () => {
    const early = `test-${newId()}`;
    const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Amsterdam', hour: '2-digit', hourCycle: 'h23' }).format(new Date()));
    if (hour === 23) return; // no later hour left today
    await db.dailySchedule.create({ data: { userId: early, enabled: true, runHour: 23, timezone: 'Europe/Amsterdam', modelKey: model.key, templates: ['product-only'], startBy: 'extension' } });
    try {
      const service = new DailyService(db, {} as never, {} as never, {} as never, {} as never, runner, library);
      expect(await service.startFromExtension(early)).toMatchObject({ state: 'waiting', runHour: 23 });
      expect((await db.dailySchedule.findUniqueOrThrow({ where: { userId: early } })).lastRunDate).toBeNull();
    } finally {
      await db.dailySchedule.delete({ where: { userId: early } });
    }
  });

  it('clears today’s drop so the extension can start it again', async () => {
    const jobs = { jobs: async () => [], cancel: async () => undefined } as never;
    const service = new DailyService(db, {} as never, jobs, {} as never, {} as never, runner, library);
    const runDate = (await db.dailySchedule.findUniqueOrThrow({ where: { userId: extensionUser } })).lastRunDate!;
    await runner.run(extensionUser, runDate); // no credits: a skipped run, still today's drop
    expect(await db.dailyRun.count({ where: { userId: extensionUser, runDate } })).toBe(1);

    expect(await service.clearToday(extensionUser)).toEqual({ cleared: true, images: 0 });
    expect(await db.dailyRun.count({ where: { userId: extensionUser, runDate } })).toBe(0);
    expect((await db.dailySchedule.findUniqueOrThrow({ where: { userId: extensionUser } })).lastRunDate).toBeNull();
    expect(await service.clearToday(extensionUser)).toEqual({ cleared: false, images: 0 });

    // A second start today gets its own outbox message (a reused key would be dropped by BullMQ).
    expect((await service.startFromExtension(extensionUser)).state).toBe('started');
    const keys = await db.$queryRaw<{ dedupe_key: string }[]>`SELECT dedupe_key FROM outbox_events WHERE payload->>'userId' = ${extensionUser} AND topic = 'daily'`;
    expect(new Set(keys.map((k) => k.dedupe_key)).size).toBe(2);
  });

  it('plans the drop, starts daily jobs and writes captions', async () => {
    await runner.run(user, '2026-12-06');
    const run = await db.dailyRun.findUniqueOrThrow({ where: { userId_runDate: { userId: user, runDate: '2026-12-06' } }, include: { entries: { orderBy: { position: 'asc' } } } });
    expect(run.status).toBe('generating');
    expect(run.expiresAt.getTime()).toBe(now.getTime() + DAILY_LIFETIME_MS);
    // Pin first, the favourite always in; at least the 4 asked for.
    expect(run.entries[0]!.productId).toBe(catalog[5]!.id);
    expect(run.entries.map((e) => e.productId)).toContain(catalog[0]!.id);
    expect(run.entries.length).toBe(4);
    expect(run.entries.every((e) => e.status === 'queued' && e.caption && e.headline && e.hashtags.length > 0)).toBe(true);
    expect(await db.dailyPin.count({ where: { userId: user } })).toBe(0);

    const jobs = await db.generationJob.findMany({ where: { userId: user }, select: { id: true, purpose: true, templateId: true, type: true, textMode: true, aspectRatio: true, settings: true } });
    expect(jobs.every((j) => j.purpose === 'daily')).toBe(true);
    // Automatic posts: text painted in by the image model, portrait 3:4. A WhatsApp chat is a
    // phone screenshot (9:16) the image model draws whole, copy included.
    // (A carousel's slide text mode lives in its settings; its job-level text mode is "none".)
    const textModeOf = (j: (typeof jobs)[number]) => (j.type === 'carousel' ? (j.settings as { carousel: { textMode: string } }).carousel.textMode : j.textMode);
    expect(jobs.map((j) => [j.type, textModeOf(j), j.aspectRatio])).toEqual(
      jobs.map((j) => (j.type === 'chat' ? ['chat', 'none', '9:16'] : [j.type, 'in-model', '3:4'])),
    );
    expect(jobs.some((j) => j.type === 'chat' && j.templateId === 'whatsapp-chat')).toBe(true);
    const specs = await db.generationItem.findMany({ where: { userId: user, job: { type: 'bulk' } }, select: { productId: true, promptSpec: true } });
    for (const item of specs) {
      const entry = run.entries.find((e) => e.productId === item.productId)!;
      expect(JSON.stringify(item.promptSpec)).toContain(entry.headline!.replace(/"/g, '\\"'));
    }
    expect(run.creditCost).toBeGreaterThan(0);

    for (const item of await db.generationItem.findMany({ where: { userId: user, status: 'queued' }, select: { id: true } })) await processor.process(item.id);
    const assets = await db.mediaAsset.findMany({ where: { userId: user }, select: { kind: true } });
    expect(assets.length).toBeGreaterThan(0);
    expect(assets.every((a) => a.kind === 'daily')).toBe(true);
    // Not in the media library.
    expect((await library.list(user, { period: 'all' })).items).toHaveLength(0);
  });

  it('does nothing on a second run for the same day', async () => {
    const before = await db.generationJob.count({ where: { userId: user } });
    await runner.run(user, '2026-12-06');
    expect(await db.generationJob.count({ where: { userId: user } })).toBe(before);
  });

  it('never gives a product the same template the next day', async () => {
    const yesterday = new Map((await db.dailyEntry.findMany({ where: { userId: user } })).map((e) => [e.productId, e.templateId]));
    const draft = await runner.draft(user, '2026-12-07', { productCount: 6, modelKey: model.key, templates: ['product-only', 'whatsapp-chat', 'product-carousel'] });
    for (const job of draft.jobs) for (const id of job.productIds) if (yesterday.has(id)) expect(job.templateId).not.toBe(yesterday.get(id));
  });

  it('skips the day when the credits don’t cover it', async () => {
    const account = await db.creditAccount.upsert({ where: { userId: poorUser }, create: { userId: poorUser, balance: 1, reserved: 0 }, update: { balance: 1 } });
    expect(account.balance).toBe(1);
    await runner.run(poorUser, '2026-12-06');
    const run = await db.dailyRun.findUniqueOrThrow({ where: { userId_runDate: { userId: poorUser, runDate: '2026-12-06' } } });
    expect([run.status, run.skipReason]).toEqual(['skipped', 'insufficient_credits']);
    expect(await db.generationJob.count({ where: { userId: poorUser } })).toBe(0);
  });

  it('runs for a custom-plan user without credits (billed at cost) and respects the monthly cap', async () => {
    await db.creditAccount.create({ data: { userId: customUser, balance: 0, reserved: 0 } });
    await runner.run(customUser, '2026-12-06');
    const run = await db.dailyRun.findUniqueOrThrow({ where: { userId_runDate: { userId: customUser, runDate: '2026-12-06' } } });
    expect(run.status).toBe('generating');
    const items = await db.generationItem.count({ where: { userId: customUser } });
    expect(items).toBeGreaterThan(0);
    expect(await db.usageCharge.count({ where: { userId: customUser, status: 'held' } })).toBe(items);
    expect(await db.creditAccount.findUnique({ where: { userId: customUser } })).toMatchObject({ balance: 0, reserved: 0 });

    await runner.run(cappedUser, '2026-12-06'); // €0.01 cap: not even one image fits
    const capped = await db.dailyRun.findUniqueOrThrow({ where: { userId_runDate: { userId: cappedUser, runDate: '2026-12-06' } } });
    expect([capped.status, capped.skipReason]).toEqual(['skipped', 'insufficient_credits']);
    expect(await db.generationJob.count({ where: { userId: cappedUser } })).toBe(0);
  });

  it('deletes the drop after 24 hours', async () => {
    now = new Date(now.getTime() + DAILY_LIFETIME_MS + 60_000);
    expect(await maintenance.sweepExpired()).toBeGreaterThanOrEqual(1);
    const run = await db.dailyRun.findUniqueOrThrow({ where: { userId_runDate: { userId: user, runDate: '2026-12-06' } }, include: { entries: true } });
    expect(run.status).toBe('expired');
    expect(run.entries.every((e) => e.caption === null && e.hashtags.length === 0)).toBe(true);
    expect(await db.mediaAsset.count({ where: { userId: user, deletedAt: null } })).toBe(0);
    const purge = await db.$queryRaw<{ n: bigint }[]>`SELECT count(*)::bigint AS n FROM outbox_events WHERE topic = 'media' AND payload->>'userId' = ${user} AND payload->>'type' = 'purge'`;
    expect(purge[0]!.n).toBeGreaterThan(0n);
  });
});
