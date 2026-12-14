/**
 * Integration test (PostgreSQL, `pnpm test:int`): a Daily Drop is planned, one post per product
 * (2–3 slides, written one after another) goes through the regular generation pipeline as `daily`
 * assets (not in the library), the post's caption and hook land on the entry,
 * a second run for the same day does nothing, and after 24 hours everything is deleted.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeImageAdapter, FakeTextAdapter, ProviderAdapterRegistry, TextModelRegistry, solidPng } from '@ellie/ai-providers';
import { InMemoryCache, newId } from '@ellie/core';
import { createPrismaClient, type DbClient } from '@ellie/db';
import { DEFAULT_CREDIT_VALUE_EUR, creditsForCost, type CreditPricer } from '@ellie/mod-credits/contracts';
import { PrismaCreditLedger } from '@ellie/mod-credits/server';
import { PrismaMeteredFunding } from '@ellie/mod-custom-plans/server';
import { CarouselPlanningService, ChatPlanningService, GenerationService, PostPlanningService } from '@ellie/mod-generation/api';
import { GenerationProcessor, JobViews } from '@ellie/mod-generation/server';
import { MediaLibrary, PrismaMediaAssetReader, PrismaMediaAssetWriter } from '@ellie/mod-media/server';
import type { ModelSource, ModelSpec } from '@ellie/mod-models/contracts';
import { loadSeedModels } from '@ellie/mod-models/server';
import type { CatalogProduct, ProductCatalog, ProductReader } from '@ellie/mod-products/contracts';
import { fakeTextModelAnswer } from '@ellie/mod-prompt-engine/api';
import { CarouselPlannerV1, ChatWriterV1, PostCopywriterV1, PostPlannerV1, PromptEngine } from '@ellie/mod-prompt-engine/server';
import { loadSeedPresets } from '@ellie/mod-prompt-library/server';
import { PrismaAiCallLog, PrismaCostEstimator } from '@ellie/mod-ai-usage/server';
import { createLogger } from '@ellie/observability';
import { InMemoryLimiter } from '@ellie/queue';
import { CachedUrlSigner, InMemoryStorage } from '@ellie/storage';
import { DailyService } from '../api/daily.service';
import { DAILY_LIFETIME_MS } from '../contracts';
import { DailyCopy, DailyMaintenance, DailyRunner } from '../server';

const RATES = { fxRate: 0.9, creditValueEur: DEFAULT_CREDIT_VALUE_EUR };
const pricer: CreditPricer = { rates: async () => RATES, creditsFor: async (usd) => (usd === null ? null : creditsForCost(usd, RATES)) };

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
  const model = seeds.find((m) => m.key === 'openai-gpt-image-2-5-flare')! as ModelSpec;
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
  const TEMPLATES = ['verhaal', 'meme', 'probleem_oplossing'];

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
    const ledger = new PrismaCreditLedger(db, 500, new PrismaMeteredFunding(db, 0.9), pricer);
    const models: ModelSource = {
      get: async (key) => (key === model.key ? model : textModel),
      list: async (o) => (o?.capability === 'text' ? [textModel] : [model]),
    };
    const products: ProductReader = {
      getForGeneration: async (_u, id) => {
        const p = catalog.find((c) => c.id === id);
        return p ? { ...p, brandStyle: null, offer: null, look: null, images: [{ id: 'img-1', storageKey: 'refs/p.png', contentType: 'image/png' }] } : null;
      },
    };
    const productCatalog: ProductCatalog = { listForDaily: async () => catalog };
    const textModels = new TextModelRegistry([], new FakeTextAdapter(fakeTextModelAnswer));
    const views = new JobViews(db, reader, urls);
    const planner = new CarouselPlanningService(products, models, new CarouselPlannerV1(), textModels, storage, { all: async () => presets });
    const chats = new ChatPlanningService(products, models, new ChatWriterV1(), textModels, storage);
    const posts = new PostPlanningService(db, products, models, new PostPlannerV1(), textModels, storage, { all: async () => presets });
    const costs = new PrismaCostEstimator(db, models);
    const generation = new GenerationService(db, ledger, models, products, { all: async () => presets }, new PromptEngine(), views, reader, costs, pricer, undefined, planner, chats, posts);
    const logger = createLogger({ service: 'test', level: 'silent' });
    library = new MediaLibrary(db, storage, urls);
    runner = new DailyRunner({
      costs,
      pricer,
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
    registry.register(Object.assign(Object.create(FakeImageAdapter.prototype), new FakeImageAdapter(), { provider: 'openai' }));
    processor = new GenerationProcessor({
      db,
      ledger,
      aiCalls: new PrismaAiCallLog({ db, models, fxRate: 0.9, logger: logger }),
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

    // No chat slide here: drawing it needs the editor's renderer (covered by the generation tests).
    const schedule = { enabled: true, productCount: 4, runHour: 7, timezone: 'Europe/Amsterdam', modelKey: model.key, language: 'nl', templates: TEMPLATES };
    await db.dailySchedule.create({ data: { userId: user, ...schedule } });
    await db.dailySchedule.create({ data: { userId: poorUser, ...schedule } });
    for (const id of [customUser, cappedUser]) await db.dailySchedule.create({ data: { userId: id, ...schedule } });
    await db.dailySchedule.create({ data: { userId: extensionUser, ...schedule, startBy: 'extension' } });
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
    const service = new DailyService(db, {} as never, {} as never, {} as never, {} as never, runner, library, {} as never);
    expect((await service.extensionStatus(extensionUser)).state).toBe('due');
    const first = await service.startFromExtension(extensionUser);
    expect(first.state).toBe('started');
    expect(await service.startFromExtension(extensionUser)).toEqual({ state: 'already', runDate: first.runDate, runHour: 7 });
    expect(await db.$queryRaw<{ n: bigint }[]>`SELECT count(*)::bigint AS n FROM outbox_events WHERE payload->>'userId' = ${extensionUser} AND topic = 'daily'`).toEqual([{ n: 1n }]);
    expect(await service.startFromExtension(`test-${newId()}`)).toEqual({ state: 'not-set-up', runDate: null });
  });

  it('lets the extension start the drop before the run hour (the hour is for the hourly start only)', async () => {
    const early = `test-${newId()}`;
    await db.dailySchedule.create({ data: { userId: early, enabled: true, runHour: 23, timezone: 'Europe/Amsterdam', modelKey: model.key, templates: ['meme'], startBy: 'extension' } });
    try {
      const service = new DailyService(db, {} as never, {} as never, {} as never, {} as never, runner, library, {} as never);
      expect((await service.extensionStatus(early)).state).toBe('due');
    } finally {
      await db.dailySchedule.delete({ where: { userId: early } });
    }
  });

  it('clears today’s drop so the extension can start it again', async () => {
    const jobs = { jobs: async () => [], cancel: async () => undefined } as never;
    const service = new DailyService(db, {} as never, jobs, {} as never, {} as never, runner, library, {} as never);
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

  it('also clears yesterday evening’s drop that is still live, never an expired one', async () => {
    const user = `test-${newId()}`;
    await db.dailySchedule.create({ data: { userId: user, enabled: true, runHour: 7, timezone: 'Europe/Amsterdam', modelKey: model.key, templates: TEMPLATES } });
    const in12h = new Date(Date.now() + 12 * 3600_000);
    const ago = new Date(Date.now() - 3600_000);
    await db.dailyRun.createMany({
      data: [
        { id: newId(), userId: user, runDate: '2000-01-02', status: 'generating', expiresAt: in12h }, // "yesterday", still live
        { id: newId(), userId: user, runDate: '2000-01-01', status: 'expired', expiresAt: ago },
      ],
    });
    try {
      const jobs = { jobs: async () => [], cancel: async () => undefined } as never;
      const service = new DailyService(db, {} as never, jobs, {} as never, {} as never, runner, library, {} as never);
      expect(await service.clearToday(user)).toEqual({ cleared: true, images: 0 });
      expect((await db.dailyRun.findMany({ where: { userId: user }, select: { runDate: true } })).map((r) => r.runDate)).toEqual(['2000-01-01']);
      expect(await service.today(user)).toEqual({ run: null });
    } finally {
      await db.dailyRun.deleteMany({ where: { userId: user } });
      await db.dailySchedule.delete({ where: { userId: user } });
    }
  });

  it('makes no automatic drop once it is switched off, and frees the day; "Run now" still works', async () => {
    const off = `test-${newId()}`;
    await db.dailySchedule.create({ data: { userId: off, enabled: true, productCount: 2, runHour: 7, timezone: 'Europe/Amsterdam', modelKey: model.key, templates: TEMPLATES } });
    try {
      await maintenance.startDue(); // claims the day and queues the run
      expect((await db.dailySchedule.findUniqueOrThrow({ where: { userId: off } })).lastRunDate).toBe('2026-12-06');
      await db.dailySchedule.update({ where: { userId: off }, data: { enabled: false } });

      await runner.run(off, '2026-12-06');
      expect(await db.dailyRun.count({ where: { userId: off } })).toBe(0);
      expect((await db.dailySchedule.findUniqueOrThrow({ where: { userId: off } })).lastRunDate).toBeNull();

      await runner.run(off, '2026-12-06', { manual: true });
      expect(await db.dailyRun.count({ where: { userId: off } })).toBe(1);
    } finally {
      await db.$executeRaw`DELETE FROM outbox_events WHERE payload->>'userId' = ${off}`;
      await db.dailyRun.deleteMany({ where: { userId: off } });
      await db.dailySchedule.delete({ where: { userId: off } });
    }
  });

  it('keeps exactly the product count; pins that don’t fit stay for the next drop', async () => {
    const pinned = `test-${newId()}`;
    await db.dailyPin.createMany({ data: [catalog[3]!, catalog[4]!].map((p) => ({ id: newId(), userId: pinned, productId: p.id })) });
    try {
      const draft = await runner.draft(pinned, '2026-12-06', { productCount: 1, modelKey: model.key, templates: TEMPLATES });
      expect(draft.productIds).toEqual([catalog[3]!.id]);
      expect(draft.pinIds).toHaveLength(1);
      const all = await runner.draft(pinned, '2026-12-06', { productCount: 4, modelKey: model.key, templates: TEMPLATES });
      expect(all.productIds).toHaveLength(4);
      expect(all.productIds.slice(0, 3)).toEqual([catalog[3]!.id, catalog[4]!.id, catalog[0]!.id]); // pins, then the favourite
    } finally {
      await db.dailyPin.deleteMany({ where: { userId: pinned } });
    }
  });

  it('plans the drop, makes one post per product and stores its caption and hook', async () => {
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

    const jobs = await db.generationJob.findMany({ where: { userId: user }, select: { id: true, purpose: true, type: true, aspectRatio: true } });
    expect(jobs.map((j) => [j.type, j.purpose, j.aspectRatio])).toEqual(jobs.map(() => ['post', 'daily', '3:4']));
    // Each entry is its post: the template the drop chose, the hook it was written with, 2–3 slides.
    const posts = await db.post.findMany({ where: { userId: user }, select: { jobId: true, templateId: true, hook: true, slideCount: true, purpose: true } });
    expect(posts).toHaveLength(run.entries.length);
    for (const entry of run.entries) {
      const post = posts.find((p) => p.jobId === entry.jobId)!;
      expect([post.templateId, post.hook, post.purpose]).toEqual([entry.templateId, entry.headline, 'daily']);
      expect(TEMPLATES).toContain(entry.templateId);
      expect(await db.generationItem.count({ where: { jobId: entry.jobId!, revisionOfItemId: null } })).toBe(post.slideCount);
    }
    expect(run.creditTenths).toBeGreaterThan(0);

    // Economy is the default: every image goes to the provider as a batch request, and a poll stores it.
    expect(await db.generationItem.count({ where: { userId: user, delivery: 'direct' } })).toBe(0);
    for (const item of await db.generationItem.findMany({ where: { userId: user, status: 'queued' }, select: { id: true } })) {
      await processor.process(item.id);
      await processor.process(item.id);
    }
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
    const draft = await runner.draft(user, '2026-12-07', { productCount: 6, modelKey: model.key, templates: TEMPLATES });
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
