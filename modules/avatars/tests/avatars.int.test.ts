/**
 * Integration test (PostgreSQL, `pnpm test:int`): avatar → portrait through the generation
 * pipeline → listener stores it → "person with product" uses it as identity reference.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeImageAdapter, ProviderAdapterRegistry, solidPng } from '@ellie/ai-providers';
import { InMemoryCache, newId } from '@ellie/core';
import { createPrismaClient, type DbClient } from '@ellie/db';
import { PrismaCreditLedger } from '@ellie/mod-credits/server';
import { GenerationService } from '@ellie/mod-generation/api';
import { GenerationProcessor, JobViews } from '@ellie/mod-generation/server';
import { MediaLibrary, PrismaMediaAssetReader, PrismaMediaAssetWriter } from '@ellie/mod-media/server';
import type { ModelSource, ModelSpec } from '@ellie/mod-models/contracts';
import { loadSeedModels } from '@ellie/mod-models/server';
import { PromptEngine } from '@ellie/mod-prompt-engine/server';
import { loadSeedPresets } from '@ellie/mod-prompt-library/server';
import type { ProductReader } from '@ellie/mod-products/contracts';
import { createLogger } from '@ellie/observability';
import { InMemoryLimiter } from '@ellie/queue';
import { CachedUrlSigner, InMemoryStorage } from '@ellie/storage';
import { AvatarPortraitListener, PrismaAvatarSource } from '../server/avatar-store';
import { AvatarsService } from '../server/avatars-service';

const RUN = Boolean(process.env.RUN_DB_TESTS && process.env.DATABASE_URL);

describe.runIf(RUN)('avatars (PostgreSQL)', () => {
  let db: DbClient;
  const storage = new InMemoryStorage();
  const user = `test-${newId()}`;
  const productId = newId();
  const model = loadSeedModels().find((m) => m.key === 'google-gemini-3-1-flash-image')! as ModelSpec;

  let avatars: AvatarsService;
  let generation: GenerationService;
  let processor: GenerationProcessor;

  beforeAll(async () => {
    db = createPrismaClient(process.env.DATABASE_URL!, { poolSize: 2 });
    await storage.putObject('refs/p.png', solidPng(64, 64, [10, 20, 30]), { contentType: 'image/png' });
    const presets = loadSeedPresets();
    const urls = new CachedUrlSigner(storage, new InMemoryCache());
    const reader = new PrismaMediaAssetReader(db);
    const ledger = new PrismaCreditLedger(db, 50);
    const models: ModelSource = { get: async () => model, list: async () => [model] };
    const products: ProductReader = {
      getForGeneration: async (_u, id) => ({ id, name: 'Serum', brand: 'Lumi', description: null, priceCents: null, brandStyle: null, images: [{ id: 'img-1', storageKey: 'refs/p.png', contentType: 'image/png' }] }),
    };
    generation = new GenerationService(
      db,
      ledger,
      models,
      products,
      { all: async () => presets },
      new PromptEngine(),
      new JobViews(db, reader, urls),
      new PrismaAvatarSource(db, reader),
    );
    avatars = new AvatarsService({ db, generation, presets: { all: async () => presets }, assets: reader, urls });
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
      views: new JobViews(db, reader, urls),
      logger: createLogger({ service: 'test', level: 'silent' }),
      limiter: new InMemoryLimiter(),
      listeners: [new AvatarPortraitListener(db)],
    });
  });

  afterAll(async () => {
    const items = await db.generationItem.findMany({ where: { userId: user }, select: { id: true } });
    await db.$executeRaw`DELETE FROM outbox_events WHERE payload->>'itemId' = ANY(${items.map((i) => i.id)})`;
    await db.avatar.deleteMany({ where: { userId: user } });
    await db.mediaAsset.deleteMany({ where: { userId: user } });
    await db.generationJob.deleteMany({ where: { userId: user } });
    await db.creditTransaction.deleteMany({ where: { userId: user } });
    await db.creditReservation.deleteMany({ where: { userId: user } });
    await db.creditAccount.deleteMany({ where: { userId: user } });
    await db.$disconnect();
  });

  const processJob = async (jobId: string) => {
    for (const item of await db.generationItem.findMany({ where: { jobId }, select: { id: true } })) await processor.process(item.id);
  };

  it('creates an avatar, generates its portrait and uses it as identity reference', async () => {
    const created = await avatars.create(user, {
      name: 'Mia',
      attributes: { gender: 'gender-female', ageRange: 'age-25-34', skinTone: 'skin-medium', hairStyle: 'hair-bob', hairColor: 'haircolor-black' },
      modelKey: model.key,
      quality: 'standard',
    });
    expect(created.status).toBe('generating');
    const pending = await db.avatar.findUniqueOrThrow({ where: { id: created.id } });
    const portraitJob = await db.generationJob.findUniqueOrThrow({ where: { id: pending.pendingJobId! } });
    expect([portraitJob.purpose, portraitJob.templateId, portraitJob.productId]).toEqual(['avatar', 'avatar-portrait', null]);

    await processJob(portraitJob.id);
    const [ready] = await avatars.list(user);
    expect(ready).toMatchObject({ id: created.id, status: 'ready' });
    expect(ready!.portraitUrl).toBeTruthy();

    // Portraits stay out of the media library.
    const library = new MediaLibrary(db, storage, new CachedUrlSigner(storage, new InMemoryCache()));
    expect((await library.list(user, { period: 'all' })).items).toHaveLength(0);

    // Person with product + avatar: the portrait is the identity reference.
    const job = await generation.create(user, {
      templateId: 'person-with-product',
      modelKey: model.key,
      quality: 'standard',
      aspectRatio: '9:16',
      text: { mode: 'none' },
      productId,
      count: 1,
      avatarId: created.id,
    });
    const item = await db.generationItem.findFirstOrThrow({ where: { jobId: job.id } });
    const refs = item.references as { role: string; storageKey: string }[];
    const portraitAsset = await db.mediaAsset.findUniqueOrThrow({ where: { id: (await db.avatar.findUniqueOrThrow({ where: { id: created.id } })).portraitAssetId! } });
    expect(refs.at(-1)).toMatchObject({ role: 'AVATAR_IDENTITY_REFERENCE', storageKey: portraitAsset.storageKey });
    expect((item.promptSpec as { positive: string }).positive).toContain('same individual as in the identity reference');

    await processJob(job.id);
    expect((await db.generationItem.findUniqueOrThrow({ where: { id: item.id } })).status).toBe('succeeded');
  });

  it('rejects an avatar that has no portrait yet', async () => {
    const created = await avatars.create(user, {
      name: 'Noor',
      attributes: { gender: 'gender-female', ageRange: 'age-18-24', skinTone: 'skin-brown', hairStyle: 'hair-braids', hairColor: 'haircolor-black' },
      modelKey: model.key,
      quality: 'standard',
    });
    await expect(
      generation.create(user, { templateId: 'person-with-product', modelKey: model.key, quality: 'standard', aspectRatio: '9:16', text: { mode: 'none' }, productId, count: 1, avatarId: created.id }),
    ).rejects.toThrow(/still being created/);
  });

  it('keeps nothing when the portrait cannot be paid for', async () => {
    // Hold every remaining credit, so nothing is available for the portrait.
    await db.$executeRaw`UPDATE credit_accounts SET reserved = balance WHERE user_id = ${user}`;
    const before = await db.avatar.count({ where: { userId: user } });
    await expect(
      avatars.create(user, {
        name: 'Sam',
        attributes: { gender: 'gender-male', ageRange: 'age-35-44', skinTone: 'skin-light', hairStyle: 'hair-short-crop', hairColor: 'haircolor-grey' },
        modelKey: model.key,
        quality: 'standard',
      }),
    ).rejects.toMatchObject({ code: 'PAYMENT_REQUIRED' });
    expect(await db.avatar.count({ where: { userId: user } })).toBe(before);
  });
});
