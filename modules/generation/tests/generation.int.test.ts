/**
 * Integration tests against the local PostgreSQL (run with `pnpm test:int`).
 * They exercise the real ledger, outbox, status machine and media writer with the fake provider.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeImageAdapter, ProviderAdapterRegistry, type ProviderErrorKind } from '@ellie/ai-providers';
import { AppError, InMemoryCache, newId } from '@ellie/core';
import { createPrismaClient, type DbClient } from '@ellie/db';
import { PrismaAiCallLog, PrismaCostEstimator } from '@ellie/mod-ai-usage/server';
import { creditsForCost, type CreditPricer, type CreditRates } from '@ellie/mod-credits/contracts';
import { PrismaCreditLedger } from '@ellie/mod-credits/server';
import { PrismaMeteredFunding } from '@ellie/mod-custom-plans/server';
import { PrismaMediaAssetReader, PrismaMediaAssetWriter } from '@ellie/mod-media/server';
import type { ModelSource, ModelSpec } from '@ellie/mod-models/contracts';
import { loadSeedModels } from '@ellie/mod-models/server';
import { PromptEngine, sampleCarouselPlan } from '@ellie/mod-prompt-engine/server';
import { loadSeedPresets } from '@ellie/mod-prompt-library/server';
import type { ProductReader } from '@ellie/mod-products/contracts';
import { solidPng } from '@ellie/ai-providers';
import { InMemoryLimiter } from '@ellie/queue';
import { CachedUrlSigner, InMemoryStorage } from '@ellie/storage';
import { createLogger } from '@ellie/observability';
import { EditorService } from '@ellie/mod-editor/server';
import { GenerationService } from '../api/generation.service';
import type { AvatarSource, CreateCarouselInput, CreateGenerationInput } from '../contracts';
import { DAILY_BATCH_MAX_WAIT_MS, GenerationProcessor } from '../server/generation-processor';
import { JobViews } from '../server/job-views';
import { PrismaGenerationStats } from '../server/generation-stats';

const RUN = Boolean(process.env.RUN_DB_TESTS && process.env.DATABASE_URL);

describe.runIf(RUN)('generation pipeline (PostgreSQL)', () => {
  let db: DbClient;
  const storage = new InMemoryStorage();
  const users: string[] = [];
  const productId = newId();
  /** A product with a saved house style (for the brand-style tests). */
  const brandedProductId = newId();
  const brandStyle = {
    palette: { primary: '#2F5D3A', secondary: '#C9B27C', accent: '#D96C2C', text: '#1B1B1B', background: '#F3EEE3' },
    typography: { headline: 'elegant high-contrast serif', body: 'light humanist sans-serif' },
    graphicStyle: 'thin gold outlines, soft rounded corners',
    mood: 'premium, calm, Japanese minimal',
    source: 'edited' as const,
  };
  const imageId = newId();
  // GPT Image 2.5 Flare, pinned to token prices that make both a typical call and the fake
  // adapter's tokens (1,100 in / 250 out) cost $0.09 ($0.045 batch), and a credit value of €0.081:
  // a real image costs exactly 1 credit (0.5 batch) and its hold (estimate + 20%) is 1.2 (0.6 batch),
  // so the ledger and at-cost arithmetic don't follow price changes.
  const RATES: CreditRates = { fxRate: 0.9, creditValueEur: 0.081 };
  const pricer: CreditPricer = { rates: async () => RATES, creditsFor: async (usd) => (usd === null ? null : creditsForCost(usd, RATES)) };
  const seedModel = loadSeedModels().find((m) => m.key === 'openai-gpt-image-2-5-flare')!;
  const model = {
    ...seedModel,
    // Own key per run: estimates come from recent images of the model, and other tests' images
    // (seed prices) must not move this test's holds.
    key: `test-flare-${newId()}`,
    params: {
      ...seedModel.params,
      costs: {
        direct: { textInput: 50, imageInput: 50, audioInput: 0, output: 140 },
        batch: { textInput: 25, imageInput: 25, audioInput: 0, output: 70 },
        typical: { inputTokens: 1_100, outputTokens: 250 },
      },
    },
  };

  const modelsSource: ModelSource = {
    get: async (key) => {
      if (key !== model.key) throw new Error('unknown model');
      return model as ModelSpec;
    },
    list: async () => [model as ModelSpec],
  };
  const products: ProductReader = {
    getForGeneration: async (_userId, id) => ({
      id,
      name: 'Glow Serum',
      brand: 'Lumi',
      description: null,
      priceCents: 2000,
      brandStyle: id === brandedProductId ? brandStyle : null,
      offer: null, look: null,
      images: [{ id: imageId, storageKey: 'refs/serum.png', contentType: 'image/png' }],
    }),
  };

  function setup(fake: FakeImageAdapter, limiter = new InMemoryLimiter(), sources: { models?: ModelSource } = {}) {
    // Custom-plan users (custom_plans row) are funded at cost; everyone else by credits.
    const ledger = new PrismaCreditLedger(db, 50, new PrismaMeteredFunding(db, 0.9), pricer);
    const models = sources.models ?? modelsSource;
    const views = new JobViews(db, new PrismaMediaAssetReader(db), new CachedUrlSigner(storage, new InMemoryCache()));
    const presets = loadSeedPresets();
    const service = new GenerationService(
      db,
      ledger,
      models,
      products,
      { all: async () => presets },
      new PromptEngine(),
      views,
      new PrismaMediaAssetReader(db),
      new PrismaCostEstimator(db, models),
      pricer,
    );
    const registry = new ProviderAdapterRegistry();
    registry.register(Object.assign(Object.create(Object.getPrototypeOf(fake)), fake, { provider: 'openai' }));
    const urls = new CachedUrlSigner(storage, new InMemoryCache());
    const mediaWriter = new PrismaMediaAssetWriter(db, storage, urls);
    const overlay = new EditorService({
      db,
      assets: new PrismaMediaAssetReader(db),
      media: mediaWriter,
      storage,
      urls,
      presets: { all: async () => presets },
    });
    const processor = new GenerationProcessor({
      db,
      ledger,
      aiCalls: new PrismaAiCallLog({ db, models, fxRate: 0.9, logger: createLogger({ service: 'test', level: 'silent' }) }),
      media: mediaWriter,
      overlay,
      // Measured focus (fake): the head in the upper middle, the product below it.
      focus: { locate: async () => [{ label: 'head', x: 0.4, y: 0.22, w: 0.2, h: 0.14 }, { label: 'product', x: 0.36, y: 0.45, w: 0.28, h: 0.45 }] },
      limiter,
      models,
      providers: registry,
      storage,
      events: { publish: async () => undefined } as never,
      views,
      logger: createLogger({ service: 'test', level: 'silent' }),
    });
    return { ledger, service, processor };
  }

  const input = (count = 1): CreateGenerationInput => ({
    templateId: 'product-only',
    productId,
    modelKey: model.key,
    quality: 'standard',
    aspectRatio: '9:16',
    count,
    text: { mode: 'none' },
  });

  const newUser = () => {
    const id = `test-${newId()}`;
    users.push(id);
    return id;
  };
  const failing = (kind: ProviderErrorKind, count: number) => new FakeImageAdapter({ failNext: { count, kind } });
  const item = (id: string) => db.generationItem.findUniqueOrThrow({ where: { id } });

  beforeAll(async () => {
    db = createPrismaClient(process.env.DATABASE_URL!, { poolSize: 4 });
    await storage.putObject('refs/serum.png', solidPng(64, 64, [200, 120, 40]), { contentType: 'image/png' });
  });

  afterAll(async () => {
    const items = await db.generationItem.findMany({ where: { userId: { in: users } }, select: { id: true } });
    const itemIds = items.map((i) => i.id);
    await db.$executeRaw`DELETE FROM outbox_events WHERE payload->>'itemId' = ANY(${itemIds})`;
    await db.mediaEdit.deleteMany({ where: { userId: { in: users } } });
    await db.mediaAsset.deleteMany({ where: { userId: { in: users } } });
    await db.generationJob.deleteMany({ where: { userId: { in: users } } });
    await db.creditTransaction.deleteMany({ where: { userId: { in: users } } });
    await db.creditReservation.deleteMany({ where: { userId: { in: users } } });
    await db.creditAccount.deleteMany({ where: { userId: { in: users } } });
    await db.usageCharge.deleteMany({ where: { userId: { in: users } } });
    await db.customPlan.deleteMany({ where: { userId: { in: users } } });
    await db.$disconnect();
  });

  it('success: reserves, generates, stores the asset and captures exactly once', async () => {
    const user = newUser();
    const { service, processor, ledger } = setup(new FakeImageAdapter());
    const job = await service.create(user, input());
    // Held: the estimate + 20% (1.2 credits); spent: the real cost (1 credit).
    expect(await ledger.balance(user)).toMatchObject({ balance: 50, reserved: 1.2, available: 48.8 });

    const outbox = await db.outboxEvent.findUnique({ where: { dedupeKey: job.items[0]!.id } });
    expect(outbox).not.toBeNull();

    await processor.process(job.items[0]!.id);
    await processor.process(job.items[0]!.id); // duplicate delivery: no-op
    const done = await service.get(user, job.id);
    expect(done.status).toBe('completed');
    expect(done.items[0]!.image?.width).toBe(288);
    expect(await ledger.balance(user)).toMatchObject({ balance: 49, reserved: 0, available: 49 });
    expect(await db.creditTransaction.count({ where: { userId: user, type: 'CAPTURE' } })).toBe(1);
  });

  it('includes the Studio prompt in the stored prompt, and leaves it out when empty', async () => {
    const user = newUser();
    const { service } = setup(new FakeImageAdapter());
    const withPrompt = await service.create(user, { ...input(), prompt: 'Black Friday: two jars for €10' });
    const without = await service.create(user, input());
    const spec = async (id: string) => (await item(id)).promptSpec as { positive: string; layerTrace: string[] };
    expect((await spec(withPrompt.items[0]!.id)).positive).toContain('"Black Friday: two jars for €10"');
    expect((await spec(without.items[0]!.id)).layerTrace).not.toContain('brief');
  });

  it('permanent failure: item fails, credits are released', async () => {
    const user = newUser();
    const { service, processor, ledger } = setup(failing('content_policy', 1));
    const job = await service.create(user, input());
    await processor.process(job.items[0]!.id);
    const after = await service.get(user, job.id);
    expect(after.status).toBe('failed');
    expect(after.items[0]!.error?.code).toBe('CONTENT_BLOCKED');
    expect(await ledger.balance(user)).toMatchObject({ balance: 50, reserved: 0, available: 50 });
  });

  it('transient failure: re-queued with a delayed outbox message, charged once after success', async () => {
    const user = newUser();
    const { service, processor, ledger } = setup(failing('rate_limited', 1));
    const job = await service.create(user, input());
    const id = job.items[0]!.id;
    await processor.process(id);
    expect((await item(id)).status).toBe('queued');
    const retry = await db.outboxEvent.findUnique({ where: { dedupeKey: `${id}-a2` } });
    expect(retry!.availableAt.getTime()).toBeGreaterThan(Date.now());
    expect(await ledger.balance(user)).toMatchObject({ reserved: 1.2 });

    await processor.process(id);
    expect((await item(id)).status).toBe('succeeded');
    expect(await ledger.balance(user)).toMatchObject({ balance: 49, reserved: 0, available: 49 });
  });

  it('uncertain outcome: retried at most once, then failed and released', async () => {
    const user = newUser();
    const { service, processor, ledger } = setup(failing('uncertain', 5));
    const job = await service.create(user, input());
    const id = job.items[0]!.id;
    await processor.process(id);
    expect(await item(id)).toMatchObject({ status: 'queued', uncertainRetries: 1 });
    await processor.process(id);
    expect((await item(id)).status).toBe('failed');
    expect(await ledger.balance(user)).toMatchObject({ balance: 50, reserved: 0, available: 50 });
    expect(await db.generationAttempt.count({ where: { itemId: id, outcome: 'uncertain' } })).toBe(2);
  });

  it('partial batch: only successful items are charged', async () => {
    const user = newUser();
    const { service, processor, ledger } = setup(failing('content_policy', 1));
    const job = await service.create(user, input(2));
    for (const it of job.items) await processor.process(it.id);
    const after = await service.get(user, job.id);
    expect(after.status).toBe('partially_failed');
    expect(await ledger.balance(user)).toMatchObject({ balance: 49, reserved: 0, available: 49 });
  });

  it('cancel before processing: queued items are cancelled and released', async () => {
    const user = newUser();
    const { service, processor, ledger } = setup(new FakeImageAdapter());
    const job = await service.create(user, input(3));
    const cancelled = await service.cancel(user, job.id);
    expect(cancelled.status).toBe('cancelled');
    await processor.process(job.items[0]!.id); // late delivery must not run
    expect(await ledger.balance(user)).toMatchObject({ balance: 50, reserved: 0, available: 50 });
  });

  it('two workers racing for one item: exactly one generates', async () => {
    const user = newUser();
    const fake = new FakeImageAdapter({ latencyMs: 50 });
    const { service, processor } = setup(fake);
    const job = await service.create(user, input());
    await Promise.all([processor.process(job.items[0]!.id), processor.process(job.items[0]!.id)]);
    expect(await db.generationAttempt.count({ where: { itemId: job.items[0]!.id } })).toBe(1);
  });

  it('abandoned in-flight item (worker killed): a redelivered job recovers it', async () => {
    const user = newUser();
    const { service, processor, ledger } = setup(new FakeImageAdapter());
    const job = await service.create(user, input());
    const id = job.items[0]!.id;
    const longAgo = new Date(Date.now() - model.timeoutMs - 120_000);
    await db.$executeRaw`UPDATE generation_items SET status = 'provider_pending', attempts = 1, updated_at = ${longAgo} WHERE id = ${id}::uuid`;

    await processor.process(id); // redelivery: not claimable, but abandoned → recovered
    expect(await item(id)).toMatchObject({ status: 'queued', uncertainRetries: 1 });
    await processor.process(id);
    expect((await item(id)).status).toBe('succeeded');
    expect(await ledger.balance(user)).toMatchObject({ balance: 49, reserved: 0, available: 49 });
  });

  it('in-flight item that is still fresh is left to its worker', async () => {
    const user = newUser();
    const { service, processor } = setup(new FakeImageAdapter());
    const job = await service.create(user, input());
    const id = job.items[0]!.id;
    await db.$executeRaw`UPDATE generation_items SET status = 'provider_pending', attempts = 1, updated_at = now() WHERE id = ${id}::uuid`;
    await processor.process(id);
    expect((await item(id)).status).toBe('provider_pending');
  });

  it('overlay text mode: the image gets an editable text layer and an edited version', async () => {
    const user = newUser();
    const { service, processor } = setup(new FakeImageAdapter());
    const job = await service.create(user, { ...input(), text: { mode: 'overlay', content: { headline: 'Glow in 7 days' } } });
    await processor.process(job.items[0]!.id);
    const done = await item(job.items[0]!.id);
    expect(done.status).toBe('succeeded');
    const asset = await db.mediaAsset.findUniqueOrThrow({ where: { id: done.mediaAssetId! } });
    expect(asset.displayKey).toContain('_edit');
    const edit = await db.mediaEdit.findUniqueOrThrow({ where: { assetId: asset.id } });
    expect((edit.document as { layers: { text: string }[] }).layers[0]!.text).toBe('Glow in 7 days');
    await db.mediaEdit.delete({ where: { assetId: asset.id } });
  });

  it('uses the product house style: in the stored prompt, and in the colours of overlay text', async () => {
    const user = newUser();
    const { service, processor } = setup(new FakeImageAdapter());
    const inModel = await service.create(user, { ...input(), productId: brandedProductId, text: { mode: 'in-model', content: { headline: 'Perfect schuim' } } });
    const spec = (await item(inModel.items[0]!.id)).promptSpec as { positive: string; brandPalette?: { accent: string } };
    expect(spec.positive).toContain('premium, calm, Japanese minimal');
    expect(spec.brandPalette?.accent).toBe('#D96C2C');

    const overlay = await service.create(user, { ...input(), productId: brandedProductId, text: { mode: 'overlay', content: { headline: 'Perfect schuim', cta: 'Shop nu' } } });
    await processor.process(overlay.items[0]!.id);
    const done = await item(overlay.items[0]!.id);
    const edit = await db.mediaEdit.findUniqueOrThrow({ where: { assetId: done.mediaAssetId! } });
    const layers = (edit.document as { layers: { role: string; background: string | null }[] }).layers;
    expect(layers.find((l) => l.role === 'headline')?.background).toBe('#F3EEE3');
    expect(layers.find((l) => l.role === 'cta')?.background).toBe('#2F5D3A');

    const carousel = await service.createCarousel(user, {
      productId: brandedProductId,
      plan: sampleCarouselPlan({ product: { name: 'Glow Serum', brand: 'Lumi', description: null }, language: 'nl' }),
      modelKey: model.key,
      aspectRatio: '3:4',
      delivery: 'direct',
      textMode: 'in-model',
    });
    const slide = (await item(carousel.items[2]!.id)).promptSpec as { positive: string };
    expect(slide.positive).toContain('thin gold outlines');
  });

  it('overlay carousel: text-free slides, and the editor lays out each slide’s copy in the house colours', async () => {
    const user = newUser();
    const { service, processor } = setup(new FakeImageAdapter());
    const plan = sampleCarouselPlan({ product: { name: 'Glow Serum', brand: 'Lumi', description: null }, language: 'nl' });
    const carousel = await service.createCarousel(user, {
      productId: brandedProductId,
      plan,
      modelKey: model.key,
      aspectRatio: '3:4',
      offer: { price: { kind: 'percent', percent: 20 }, freeShipping: true },
      delivery: 'direct',
      textMode: 'overlay',
    });
    const first = (await item(carousel.items[0]!.id)).promptSpec as { positive: string; slideOverlay?: { role: string } };
    expect(first.positive).toContain('NO text, letters, numbers');
    expect(first.positive).not.toContain(plan.problem.headline);
    expect(first.slideOverlay?.role).toBe('problem');

    await processor.process(carousel.items[0]!.id);
    const done = await item(carousel.items[0]!.id);
    expect(done.status).toBe('succeeded');
    const edit = await db.mediaEdit.findUniqueOrThrow({ where: { assetId: done.mediaAssetId! } });
    const document = edit.document as { frame?: unknown; layers: { id: string; text: string; y: number; background: string | null }[] };
    // Full-bleed photo in the job's own shape; the copy goes around the measured focus.
    expect(document.frame).toBeUndefined();
    expect((await item(carousel.items[0]!.id)).promptSpec).toMatchObject({ params: { aspectRatio: '3:4' } });
    const layers = document.layers;
    expect(layers.map((l) => l.text)).toEqual([plan.problem.headline, ...plan.problem.captions]);
    expect(layers[0]!.y).toBeLessThan(0.22);
    expect(layers[0]!.background).toBe('#F3EEE3');

    const last = (await item(carousel.items[2]!.id)).promptSpec as { slideOverlay?: { role: string; offer: { deal?: string; shipping?: string } } };
    expect(last.slideOverlay).toMatchObject({ role: 'conversion', offer: { deal: '-20%' } });
    expect(last.slideOverlay?.offer.shipping).toBeTruthy();
  });

  it('carousel with a price offer: the deal and prices appear on the last slide only', async () => {
    const user = newUser();
    const { service } = setup(new FakeImageAdapter());
    const carousel = await service.createCarousel(user, {
      productId,
      plan: sampleCarouselPlan({ product: { name: 'Glow Serum', brand: 'Lumi', description: null }, language: 'nl' }),
      modelKey: model.key,
      aspectRatio: '3:4',
      offer: { price: { kind: 'sale', salePriceCents: 1000 }, freeShipping: true },
      delivery: 'direct',
      textMode: 'in-model',
    });
    const specs = await Promise.all(carousel.items.map(async (i) => ((await item(i.id)).promptSpec as { positive: string }).positive));
    expect(specs[2]).toMatch(/old price "€20" small and crossed out .* new price "€10"/);
    expect(specs[2]).toContain('"GRATIS VERZENDING"');
    expect(specs[0]).not.toContain('€10');
    expect(specs[1]).not.toContain('€10');
  });

  it('price offers: the sale price in the prompt; old price, shipping and both deal badges in the overlay', async () => {
    const user = newUser();
    const { service, processor } = setup(new FakeImageAdapter());
    const sale = await service.create(user, { ...input(), text: { mode: 'in-model', offer: { price: { kind: 'sale', salePriceCents: 1495 } }, language: 'nl' } });
    const spec = (await item(sale.items[0]!.id)).promptSpec as { positive: string };
    expect(spec.positive).toContain('"€14,95"');
    expect(spec.positive).toMatch(/"€20" as the old price/);

    const deal = await service.create(user, {
      ...input(),
      text: { mode: 'overlay', offer: { price: { kind: 'percent', percent: 25 }, bundle: { buy: 1, free: 1 }, freeShipping: true } },
    });
    await processor.process(deal.items[0]!.id);
    const done = await item(deal.items[0]!.id);
    const edit = await db.mediaEdit.findUniqueOrThrow({ where: { assetId: done.mediaAssetId! } });
    const layers = (edit.document as { layers: { role: string; text: string; strike?: boolean }[] }).layers;
    expect(layers.map((l) => [l.role, l.text])).toEqual([
      ['price', '€15'],
      ['was-price', '€20'],
      ['shipping', 'GRATIS VERZENDING'],
      ['deal', '-25%'],
      ['deal', '1+1 GRATIS'],
    ]);
    expect(layers[1]!.strike).toBe(true);

    await expect(
      service.createBulk(user, {
        ...input(),
        text: { mode: 'in-model', offer: { price: { kind: 'sale', salePriceCents: 1000 }, bundle: { buy: 2, free: 1 } } },
        products: [
          { productId, count: 1 },
          { productId: newId(), count: 1 },
        ],
        delivery: 'direct',
      }),
    ).rejects.toThrow(/sale price belongs to one product/);
  });

  it('bulk: several products in one job, staggered, product per item, charged per success', async () => {
    const user = newUser();
    const { service, processor, ledger } = setup(new FakeImageAdapter());
    const otherProduct = newId();
    const job = await service.createBulk(user, {
      templateId: 'product-only',
      modelKey: model.key,
      quality: 'standard',
      aspectRatio: '9:16',
      text: { mode: 'none' },
      products: [
        { productId, count: 9 },
        { productId: otherProduct, count: 3 },
      ],
      delivery: 'direct',
    });
    expect(job.type).toBe('bulk');
    expect(job.items).toHaveLength(12);
    expect(job.productId).toBeNull();
    expect(job.items.filter((i) => i.productId === otherProduct)).toHaveLength(3);
    expect(await ledger.balance(user)).toMatchObject({ reserved: 14.4 });

    // Staggered: the burst (model.maxConcurrency) is due now, later items in the future.
    const outbox = await db.outboxEvent.findMany({ where: { dedupeKey: { in: job.items.map((i) => i.id) } } });
    const later = outbox.filter((o) => o.availableAt.getTime() > Date.now() + 500);
    expect(later.length).toBe(12 - model.maxConcurrency);

    for (const it of job.items.slice(0, 3)) await processor.process(it.id);
    const assets = await db.mediaAsset.findMany({ where: { userId: user }, select: { productId: true } });
    expect(assets).toHaveLength(3);
    expect(assets.every((a) => a.productId === productId)).toBe(true);

    const cancelled = await service.cancel(user, job.id);
    expect(cancelled.status).toBe('partially_failed');
    expect(cancelled.items.filter((i) => i.status === 'cancelled')).toHaveLength(9);
    expect(await ledger.balance(user)).toMatchObject({ balance: 47, reserved: 0, available: 47 });
  });

  it('capacity full: the item is deferred, not attempted, and runs once capacity frees up', async () => {
    const user = newUser();
    const limiter = new InMemoryLimiter();
    const { service, processor } = setup(new FakeImageAdapter(), limiter);
    const job = await service.create(user, input());
    const id = job.items[0]!.id;
    // The user already has 4 items generating elsewhere (the per-user limit).
    const blocker = await limiter.acquire(`lim:user:${user}`, 4, 60_000);
    const extra = await Promise.all([1, 2, 3].map(() => limiter.acquire(`lim:user:${user}`, 4, 60_000)));

    await processor.process(id);
    expect(await item(id)).toMatchObject({ status: 'queued', attempts: 0 });
    const deferrals = await db.outboxEvent.count({ where: { dedupeKey: { startsWith: `${id}-d` } } });
    expect(deferrals).toBe(1);

    await limiter.release(`lim:user:${user}`, blocker!);
    for (const lease of extra) await limiter.release(`lim:user:${user}`, lease!);
    await processor.process(id);
    expect((await item(id)).status).toBe('succeeded');
  });

  it('not enough credits: nothing is created or held', async () => {
    const user = newUser();
    const { service, ledger } = setup(new FakeImageAdapter());
    await ledger.balance(user); // opens the account with 50 credits
    await db.creditAccount.update({ where: { userId: user }, data: { reserved: 490 } }); // tenths: 49 credits, 1 left
    const error = await service.create(user, input(2)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe('PAYMENT_REQUIRED');
    expect(await db.generationJob.count({ where: { userId: user } })).toBe(0);
    expect((await ledger.balance(user)).reserved).toBe(49);
  });
  describe('batch delivery', () => {
    const bulk = (count: number) => ({
      templateId: 'product-only',
      modelKey: model.key,
      quality: 'standard',
      aspectRatio: '9:16',
      text: { mode: 'none' as const },
      products: [{ productId, count }],
      delivery: 'batch' as const,
    });

    it('submits once, polls until the provider is done, then stores and charges once', async () => {
      const user = newUser();
      const { service, processor, ledger } = setup(new FakeImageAdapter({ batchLatencyMs: 300 }));
      const job = await service.createBulk(user, bulk(1));
      expect(job.delivery).toBe('batch');
      const id = job.items[0]!.id;

      await processor.process(id);
      const submitted = await item(id);
      expect(submitted.status).toBe('provider_pending');
      expect(submitted.providerRequestId).toMatch(/^fake_batch_/);
      expect(await db.outboxEvent.count({ where: { dedupeKey: { startsWith: `${id}-p` } } })).toBe(1);

      await processor.process(id); // poll: still pending → another poll scheduled
      expect((await item(id)).status).toBe('provider_pending');
      expect(await db.outboxEvent.count({ where: { dedupeKey: { startsWith: `${id}-p` } } })).toBe(2);

      await new Promise((resolve) => setTimeout(resolve, 350));
      await processor.process(id);
      await processor.process(id); // a late duplicate poll is a no-op
      expect((await item(id)).status).toBe('succeeded');
      expect((await service.get(user, job.id)).status).toBe('completed');
      const attempts = await db.generationAttempt.findMany({ where: { itemId: id } });
      expect(attempts.map((a) => [a.outcome, a.providerRequestId?.startsWith('fake_batch_')])).toEqual([['succeeded', true]]);
      expect(await db.creditTransaction.count({ where: { userId: user, type: 'CAPTURE' } })).toBe(1);
      expect(await ledger.balance(user)).toMatchObject({ reserved: 0 });
    });

    it('a batch that did not run is generated directly instead (the user still pays the batch price)', async () => {
      const user = newUser();
      const { service, processor } = setup(failing('unavailable', 1));
      const job = await service.createBulk(user, bulk(1));
      const id = job.items[0]!.id;
      await processor.process(id); // submit (the fake batch will report "unavailable")
      await processor.process(id); // poll → failed → retry as a direct call
      const retry = await item(id);
      expect(retry.status).toBe('queued');
      expect(retry.delivery).toBe('direct');
      await processor.process(id);
      expect((await item(id)).status).toBe('succeeded');
      const attempts = await db.generationAttempt.findMany({ where: { itemId: id }, orderBy: { attemptNo: 'asc' } });
      expect(attempts.map((a) => [a.outcome, a.providerRequestId?.startsWith('fake_batch_')])).toEqual([
        ['failed', true],
        ['succeeded', false],
      ]);
    });

    it('a Daily Drop batch that takes too long is cancelled and generated directly', async () => {
      const user = newUser();
      const { service, processor } = setup(new FakeImageAdapter({ batchLatencyMs: 60_000 }));
      const job = await service.createBulk(user, bulk(1));
      const id = job.items[0]!.id;
      await db.generationJob.update({ where: { id: job.id }, data: { purpose: 'daily' } });
      await processor.process(id); // submit

      await processor.process(id); // within the limit: just another poll
      expect((await item(id)).status).toBe('provider_pending');

      await db.generationItem.update({ where: { id }, data: { batchSubmittedAt: new Date(Date.now() - DAILY_BATCH_MAX_WAIT_MS - 60_000) } });
      await processor.process(id); // over the limit: the provider is asked to cancel, polling goes on
      expect((await item(id)).status).toBe('provider_pending');

      await processor.process(id); // the provider reports it cancelled → direct
      expect(await item(id)).toMatchObject({ status: 'queued', delivery: 'direct' });
      await processor.process(id);
      expect((await item(id)).status).toBe('succeeded');
      const attempts = await db.generationAttempt.findMany({ where: { itemId: id }, orderBy: { attemptNo: 'asc' } });
      expect(attempts.map((a) => [a.outcome, a.providerRequestId?.startsWith('fake_batch_')])).toEqual([
        ['failed', true],
        ['succeeded', false],
      ]);
    });

    it('the reconciler leaves waiting batch requests alone', async () => {
      const user = newUser();
      const { service, processor } = setup(new FakeImageAdapter({ batchLatencyMs: 60_000 }));
      const job = await service.createBulk(user, bulk(1));
      const id = job.items[0]!.id;
      await processor.process(id);
      await db.generationItem.update({ where: { id }, data: { updatedAt: new Date(Date.now() - 60 * 60_000) } });
      await processor.reconcileStuckItems();
      expect((await item(id)).status).toBe('provider_pending');
    });
  });

  describe('revisions (adjust / regenerate)', () => {
    it('adjusts a finished image for free: the image goes in as edit source, the result becomes a version', async () => {
      const user = newUser();
      const { service, processor, ledger } = setup(new FakeImageAdapter());
      const job = await service.create(user, input());
      const original = job.items[0]!.id;
      await processor.process(original);
      const asset = await db.mediaAsset.findUniqueOrThrow({ where: { id: (await item(original)).mediaAssetId! } });

      const running = await service.revise(user, original, { mode: 'adjust', instruction: 'make the background lighter' });
      expect(running.status).toBe('running');
      expect(running.items).toHaveLength(1);
      const version = running.items[0]!.versions[0]!;
      expect(version).toMatchObject({ mode: 'adjust', note: 'make the background lighter', status: 'queued' });
      expect(running.items[0]!.revisionsLeft).toBe(2);
      const row = await item(version.id);
      expect(row.creditTenths).toBe(0);
      expect((row.references as { role: string; storageKey: string }[])[0]).toMatchObject({ role: 'EDIT_SOURCE', storageKey: asset.storageKey });
      expect((row.promptSpec as { positive: string }).positive).toContain('make the background lighter');

      await processor.process(version.id);
      const done = await service.get(user, job.id);
      expect(done.status).toBe('completed');
      expect(done.items[0]!.versions[0]!.image).not.toBeNull();
      expect(await ledger.balance(user)).toMatchObject({ balance: 49, reserved: 0 });
    });

    it('allows three revisions per image (across its versions), then stops', async () => {
      const user = newUser();
      const { service, processor } = setup(new FakeImageAdapter());
      const job = await service.create(user, input());
      let latest = job.items[0]!.id;
      await processor.process(latest);
      for (let n = 0; n < 3; n++) {
        const next = await service.revise(user, latest, n === 1 ? { mode: 'adjust', instruction: 'add a plant' } : { mode: 'regenerate' });
        latest = next.items[0]!.versions.at(-1)!.id;
        await processor.process(latest);
      }
      const after = await service.get(user, job.id);
      expect(after.items[0]!.versions).toHaveLength(3);
      expect(after.items[0]!.revisionsLeft).toBe(0);
      await expect(service.revise(user, latest, { mode: 'regenerate' })).rejects.toThrow(/3 adjustments/);
      await expect(service.revise(user, job.items[0]!.id, { mode: 'regenerate' })).rejects.toThrow(/3 adjustments/);
    });

    it('refuses images that are not ready and other users’ images', async () => {
      const user = newUser();
      const { service } = setup(new FakeImageAdapter());
      const job = await service.create(user, input());
      await expect(service.revise(user, job.items[0]!.id, { mode: 'regenerate' })).rejects.toThrow(/until the image is ready/);
      await expect(service.revise(newUser(), job.items[0]!.id, { mode: 'regenerate' })).rejects.toThrow(AppError);
    });
  });

  describe('carousels', () => {
    const carousel = (): CreateCarouselInput => ({
      productId,
      plan: sampleCarouselPlan({ product: { name: 'Glow Serum', brand: 'Lumi', description: null }, language: 'nl' }),
      modelKey: model.key,
      aspectRatio: '3:4',
      textMode: 'in-model',
      delivery: 'direct',
    });
    const items = (jobId: string) => db.generationItem.findMany({ where: { jobId }, orderBy: { index: 'asc' } });

    it('without an avatar: slide 1 first, then slides 2–3 with slide 1 as the face reference', async () => {
      const user = newUser();
      const { service, processor, ledger } = setup(new FakeImageAdapter());
      const job = await service.createCarousel(user, carousel());
      expect(job.type).toBe('carousel');
      expect((await items(job.id)).map((i) => i.status)).toEqual(['queued', 'blocked', 'blocked']);
      expect(await ledger.balance(user)).toMatchObject({ reserved: 3.6 });
      const [one, two, three] = await items(job.id);
      expect(await db.outboxEvent.count({ where: { dedupeKey: { in: [two!.id, three!.id] } } })).toBe(0);
      expect((one!.references as unknown[]).length).toBe(0); // the problem slide never shows the product

      await processor.process(one!.id);
      const released = await items(job.id);
      expect(released.map((i) => i.status)).toEqual(['succeeded', 'queued', 'queued']);
      const slideOne = await db.mediaAsset.findUniqueOrThrow({ where: { id: released[0]!.mediaAssetId! } });
      for (const slide of released.slice(1)) {
        expect(slide.references).toContainEqual(expect.objectContaining({ role: 'AVATAR_IDENTITY_REFERENCE', storageKey: slideOne.storageKey }));
        expect(await db.outboxEvent.count({ where: { dedupeKey: slide.id } })).toBe(1);
      }

      await processor.process(two!.id);
      await processor.process(three!.id);
      expect((await service.get(user, job.id)).status).toBe('completed');
      expect(await ledger.balance(user)).toMatchObject({ balance: 47, reserved: 0 });
    });

    it('if slide 1 fails for good, slides 2–3 fail too and nothing is charged', async () => {
      const user = newUser();
      const { service, processor, ledger } = setup(failing('content_policy', 1));
      const job = await service.createCarousel(user, carousel());
      const [one] = await items(job.id);
      await processor.process(one!.id);
      const after = await items(job.id);
      expect(after.map((i) => i.status)).toEqual(['failed', 'failed', 'failed']);
      expect(after[1]!.errorCode).toBe('CAROUSEL_SLIDE_1_FAILED');
      expect((await service.get(user, job.id)).status).toBe('failed');
      expect(await ledger.balance(user)).toMatchObject({ balance: 50, reserved: 0 });
    });

    it('cancelling releases the slides that are still waiting', async () => {
      const user = newUser();
      const { service, ledger } = setup(new FakeImageAdapter());
      const job = await service.createCarousel(user, carousel());
      await service.cancel(user, job.id);
      expect((await items(job.id)).map((i) => i.status)).toEqual(['cancelled', 'cancelled', 'cancelled']);
      expect(await ledger.balance(user)).toMatchObject({ balance: 50, reserved: 0 });
    });

    it('with a saved avatar: all three slides start at once with the avatar portrait', async () => {
      const user = newUser();
      const portrait = { imageId: newId(), storageKey: 'avatars/mia.png', contentType: 'image/png' };
      await storage.putObject(portrait.storageKey, solidPng(64, 64, [90, 60, 50]), { contentType: 'image/png' });
      const avatars: AvatarSource = {
        getForGeneration: async (_u, id) => ({ id, kind: 'fictional', name: 'Mia', notes: null, photos: [], attributes: { gender: 'gender-female' }, portrait }),
      };
      const { processor } = setup(new FakeImageAdapter());
      const ledger = new PrismaCreditLedger(db, 50, null, pricer);
      const views = new JobViews(db, new PrismaMediaAssetReader(db), new CachedUrlSigner(storage, new InMemoryCache()));
      const presets = loadSeedPresets();
      const service = new GenerationService(db, ledger, modelsSource, products, { all: async () => presets }, new PromptEngine(), views, new PrismaMediaAssetReader(db), new PrismaCostEstimator(db, modelsSource), pricer, avatars);
      const job = await service.createCarousel(user, { ...carousel(), avatarId: newId() });
      const all = await items(job.id);
      expect(all.map((i) => i.status)).toEqual(['queued', 'queued', 'queued']);
      for (const slide of all) expect(slide.references).toContainEqual(expect.objectContaining({ role: 'AVATAR_IDENTITY_REFERENCE', storageKey: portrait.storageKey }));
      for (const slide of all) await processor.process(slide.id);
      expect((await views.job(user, job.id))!.status).toBe('completed');
      expect(await ledger.balance(user)).toMatchObject({ balance: 47, reserved: 0 });
    });
  });

  describe('custom plan (pay-as-you-go at cost)', () => {
    /** The test model at $0.09 per image × 0.9 €/$ = €0.081 per image (no surcharge: cloud costs are booked per day). */
    const FLASH_MICROS = 81_000;
    /** What's held up front: the estimate ($0.09 history or typical call) + 20% headroom. */
    const HOLD_MICROS = Math.round(FLASH_MICROS * 1.2);
    const customUser = async (terms: { monthlyCapCents?: number | null } = {}) => {
      const user = newUser();
      await db.customPlan.create({ data: { userId: user, monthlyCapCents: terms.monthlyCapCents ?? null, assignedBy: 'test-admin' } });
      return user;
    };
    const charges = (user: string) => db.usageCharge.findMany({ where: { userId: user }, orderBy: { createdAt: 'asc' } });

    it('generates without touching credits and bills the image at cost once', async () => {
      const user = await customUser();
      const { service, processor, ledger } = setup(new FakeImageAdapter());
      await ledger.balance(user);
      await db.creditAccount.update({ where: { userId: user }, data: { balance: 0 } }); // no credits at all
      const job = await service.create(user, input(2));
      expect((await charges(user)).map((c) => [c.status, c.priceMicros])).toEqual([
        ['held', HOLD_MICROS],
        ['held', HOLD_MICROS],
      ]);
      for (const it of job.items) {
        await processor.process(it.id);
        await processor.process(it.id); // duplicate delivery: still billed once
      }
      expect((await charges(user)).map((c) => [c.status, c.priceMicros])).toEqual([
        ['captured', FLASH_MICROS],
        ['captured', FLASH_MICROS],
      ]);
      expect(await ledger.balance(user)).toMatchObject({ balance: 0, reserved: 0, funding: 'custom' });
      // The job shows what it really cost: the billed euros (less than what was held up front).
      const billed = {
        capturedFor: async (_u: string, ids: readonly string[]) =>
          new Map((await db.usageCharge.findMany({ where: { id: { in: [...ids] }, status: 'captured' } })).map((c) => [c.id, c.priceMicros])),
      };
      const views = new JobViews(db, new PrismaMediaAssetReader(db), new CachedUrlSigner(storage, new InMemoryCache()), billed);
      expect((await views.job(user, job.id))!.spent).toEqual({ credits: 0, eur: (2 * FLASH_MICROS) / 1_000_000 });
      // Each attempt's cost is recorded once, from the provider's tokens (duplicate delivery included).
      const calls = await db.aiCall.findMany({ where: { userId: user } });
      expect(calls.map((c) => [c.kind, c.costMicroUsd, c.costMicroEur, c.estimated, c.inputTokens, c.outputTokens])).toEqual([
        ['image', 90_000, 81_000, false, 1_100, 250],
        ['image', 90_000, 81_000, false, 1_100, 250],
      ]);
      expect(new Set(calls.map((c) => c.itemId))).toEqual(new Set(job.items.map((i) => i.id)));
      expect(await db.creditReservation.count({ where: { userId: user } })).toBe(0);
    });

    it('a failed image is never billed; cancelling releases the queued ones', async () => {
      const user = await customUser();
      const failed = setup(failing('content_policy', 1));
      const job = await failed.service.create(user, input());
      await failed.processor.process(job.items[0]!.id);
      expect((await charges(user)).map((c) => c.status)).toEqual(['released']);

      const { service } = setup(new FakeImageAdapter());
      const queued = await service.create(user, input(3));
      await service.cancel(user, queued.id);
      expect((await charges(user)).filter((c) => c.status === 'released')).toHaveLength(4);
    });

    it('holds at cost (no margin, no surcharge), and refuses (creating nothing) above the monthly cap', async () => {
      const user = await customUser({ monthlyCapCents: 20 }); // €0.20 a month
      const { service } = setup(new FakeImageAdapter());
      await service.create(user, input());
      expect((await charges(user))[0]).toMatchObject({ priceMicros: HOLD_MICROS, marginBps: 0 });
      const error = await service.create(user, input(2)).catch((e: unknown) => e);
      expect((error as AppError).code).toBe('PAYMENT_REQUIRED');
      expect((error as AppError).details).toMatchObject({ reason: 'monthly_cap' });
      expect(await db.generationJob.count({ where: { userId: user } })).toBe(1);
      expect(await charges(user)).toHaveLength(1);
    });

    it('batch delivery is billed at half the provider cost', async () => {
      const user = await customUser();
      const { service } = setup(new FakeImageAdapter());
      await service.createBulk(user, {
        templateId: 'product-only',
        modelKey: model.key,
        quality: 'standard',
        aspectRatio: '9:16',
        text: { mode: 'none' },
        products: [{ productId, count: 1 }],
        delivery: 'batch',
      });
      // Held at the batch estimate ($0.045 + 20%); capture bills the real batch cost.
      expect((await charges(user))[0]).toMatchObject({ priceMicros: Math.round((FLASH_MICROS / 2) * 1.2), providerCostMicroUsd: 54_000 });
    });

    it('revisions: free for credit users, billed at cost on a custom plan', async () => {
      const { service, processor, ledger } = setup(new FakeImageAdapter());
      const creditUser = newUser();
      const paid = await service.create(creditUser, input());
      await processor.process(paid.items[0]!.id);
      const free = await service.revise(creditUser, paid.items[0]!.id, { mode: 'regenerate' });
      await processor.process(free.items[0]!.versions[0]!.id);
      expect(await ledger.balance(creditUser)).toMatchObject({ balance: 49, reserved: 0 });
      expect(await charges(creditUser)).toHaveLength(0);

      const user = await customUser();
      const job = await service.create(user, input());
      await processor.process(job.items[0]!.id);
      const revised = await service.revise(user, job.items[0]!.id, { mode: 'regenerate' });
      await processor.process(revised.items[0]!.versions[0]!.id);
      expect((await charges(user)).map((c) => [c.status, c.priceMicros])).toEqual([
        ['captured', FLASH_MICROS],
        ['captured', FLASH_MICROS],
      ]);

      // The admin's overcharge check reads the tokens of each billed item's succeeded attempt.
      const billed = (await charges(user)).map((c) => c.id);
      const tokens = await new PrismaGenerationStats(db).itemTokens(billed);
      expect(tokens).toHaveLength(2);
      for (const row of tokens) expect(row).toMatchObject({ modelKey: model.key, delivery: 'direct', inputTokens: expect.any(Number), outputTokens: expect.any(Number) });
      expect(await new PrismaGenerationStats(db).itemTokens([])).toEqual([]);
    });

    it('a model without a cost price can’t be used on a custom plan', async () => {
      const user = await customUser();
      const unpriced = { ...model, params: { ...model.params, costs: undefined } } as ModelSpec;
      const { service } = setup(new FakeImageAdapter(), undefined, { models: { get: async () => unpriced, list: async () => [unpriced] } });
      await expect(service.create(user, input())).rejects.toThrow(/no cost price/);
      expect(await db.generationJob.count({ where: { userId: user } })).toBe(0);
    });
  });
});
