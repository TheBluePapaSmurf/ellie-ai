/**
 * Integration test (PostgreSQL, `pnpm test:int`): avatar → portrait through the generation
 * pipeline → listener stores it → "person with product" uses it as identity reference.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeImageAdapter, ProviderAdapterRegistry, solidPng } from '@ellie/ai-providers';
import { InMemoryCache, newId } from '@ellie/core';
import { createPrismaClient, type DbClient } from '@ellie/db';
import { DEFAULT_CREDIT_VALUE_EUR, creditsForCost, type CreditPricer } from '@ellie/mod-credits/contracts';
import { PrismaCreditLedger } from '@ellie/mod-credits/server';
import { GenerationService } from '@ellie/mod-generation/api';
import { GenerationProcessor, JobViews } from '@ellie/mod-generation/server';
import type { MediaJob } from '@ellie/mod-media/contracts';
import { MediaLibrary, MediaPurgeProcessor, PrismaMediaAssetReader, PrismaMediaAssetWriter } from '@ellie/mod-media/server';
import type { ModelSource, ModelSpec } from '@ellie/mod-models/contracts';
import { loadSeedModels } from '@ellie/mod-models/server';
import { PromptEngine } from '@ellie/mod-prompt-engine/server';
import { loadSeedPresets } from '@ellie/mod-prompt-library/server';
import type { ProductReader } from '@ellie/mod-products/contracts';
import { PrismaAiCallLog, PrismaCostEstimator } from '@ellie/mod-ai-usage/server';
import { createLogger } from '@ellie/observability';
import { InMemoryLimiter } from '@ellie/queue';
import { CachedUrlSigner, InMemoryStorage } from '@ellie/storage';
import { AvatarPortraitListener, PrismaAvatarSource } from '../server/avatar-store';
import { AvatarsService } from '../server/avatars-service';

const RATES = { fxRate: 0.9, creditValueEur: DEFAULT_CREDIT_VALUE_EUR };
const pricer: CreditPricer = { rates: async () => RATES, creditsFor: async (usd) => (usd === null ? null : creditsForCost(usd, RATES)) };

const RUN = Boolean(process.env.RUN_DB_TESTS && process.env.DATABASE_URL);

describe.runIf(RUN)('avatars (PostgreSQL)', () => {
  let db: DbClient;
  const storage = new InMemoryStorage();
  const user = `test-${newId()}`;
  const selfUser = `test-${newId()}`;
  const productId = newId();
  const model = loadSeedModels().find((m) => m.key === 'openai-gpt-image-2-5-flare')! as ModelSpec;

  let avatars: AvatarsService;
  let generation: GenerationService;
  let processor: GenerationProcessor;

  beforeAll(async () => {
    db = createPrismaClient(process.env.DATABASE_URL!, { poolSize: 2 });
    await storage.putObject('refs/p.png', solidPng(64, 64, [10, 20, 30]), { contentType: 'image/png' });
    const presets = loadSeedPresets();
    const urls = new CachedUrlSigner(storage, new InMemoryCache());
    const reader = new PrismaMediaAssetReader(db);
    const ledger = new PrismaCreditLedger(db, 500, null, pricer);
    const models: ModelSource = { get: async () => model, list: async () => [model] };
    const products: ProductReader = {
      getForGeneration: async (_u, id) => ({ id, name: 'Serum', brand: 'Lumi', description: null, priceCents: null, brandStyle: null, look: null, images: [{ id: 'img-1', storageKey: 'refs/p.png', contentType: 'image/png' }] }),
    };
    generation = new GenerationService(
      db,
      ledger,
      models,
      products,
      { all: async () => presets },
      new PromptEngine(),
      new JobViews(db, reader, urls),
      reader,
      new PrismaCostEstimator(db, models),
      pricer,
      new PrismaAvatarSource(db, reader),
    );
    avatars = new AvatarsService({ db, generation, presets: { all: async () => presets }, assets: reader, urls, storage, models });
    const registry = new ProviderAdapterRegistry();
    registry.register(Object.assign(Object.create(FakeImageAdapter.prototype), new FakeImageAdapter(), { provider: 'openai' }));
    processor = new GenerationProcessor({
      db,
      ledger,
      aiCalls: new PrismaAiCallLog({ db, models, fxRate: 0.9, logger: createLogger({ service: 'test', level: 'silent' }) }),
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
    const users = [user, selfUser];
    const items = await db.generationItem.findMany({ where: { userId: { in: users } }, select: { id: true } });
    await db.$executeRaw`DELETE FROM outbox_events WHERE payload->>'itemId' = ANY(${items.map((i) => i.id)}) OR payload->>'userId' = ANY(${users})`;
    await db.avatar.deleteMany({ where: { userId: { in: users } } });
    await db.mediaAsset.deleteMany({ where: { userId: { in: users } } });
    await db.generationJob.deleteMany({ where: { userId: { in: users } } });
    await db.creditTransaction.deleteMany({ where: { userId: { in: users } } });
    await db.creditReservation.deleteMany({ where: { userId: { in: users } } });
    await db.creditAccount.deleteMany({ where: { userId: { in: users } } });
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

  describe('your own avatar ("Myself")', () => {
    let n = 0;
    /** A browser upload of a photo (distinct colour per photo, so none is a duplicate). */
    const upload = async (side = 1024) => {
      const key = `uploads/${selfUser}/${newId()}`;
      n += 1;
      await storage.putObject(key, solidPng(side, side, [n * 20, 100, 200 - n * 10]), { contentType: 'image/png' });
      return { uploadKey: key };
    };
    const selfInput = async (count = 3) => ({
      name: 'Sanne',
      attributes: { gender: 'gender-female', ageRange: 'age-35-44' },
      notes: 'round glasses',
      photos: await Promise.all(Array.from({ length: count }, () => upload())),
      consent: true as const,
      modelKey: model.key,
      quality: 'standard',
    });
    const personJob = (avatarId: string, selfConsent?: true) =>
      generation.create(selfUser, {
        templateId: 'person-with-product',
        modelKey: model.key,
        quality: 'standard',
        aspectRatio: '9:16',
        text: { mode: 'none' },
        productId,
        count: 1,
        avatarId,
        ...(selfConsent ? { selfConsent } : {}),
      });
    let selfId: string;

    it('refuses photos that are too small', async () => {
      const input = await selfInput();
      input.photos[1] = await upload(400);
      await expect(avatars.createSelf(selfUser, input)).rejects.toThrow(/sharper, larger photo/i);
      expect(await db.avatar.count({ where: { userId: selfUser } })).toBe(0);
    });

    it('creates it from the photos, with consent, and makes the portrait from them', async () => {
      const created = await avatars.createSelf(selfUser, await selfInput(3));
      selfId = created.id;
      expect(created).toMatchObject({ kind: 'self', status: 'generating' });
      const row = await db.avatar.findUniqueOrThrow({ where: { id: created.id }, include: { photos: { orderBy: { position: 'asc' } } } });
      expect(row.consentAt).toBeInstanceOf(Date);
      expect(row.consentVersion).toBe(1);
      expect(row.photos).toHaveLength(3);
      for (const photo of row.photos) {
        expect(await storage.exists(photo.storageKey)).toBe(true);
        expect(await storage.exists(photo.thumbKey)).toBe(true);
      }

      const item = await db.generationItem.findFirstOrThrow({ where: { jobId: row.pendingJobId! } });
      const refs = item.references as { role: string; storageKey: string }[];
      expect(refs.map((r) => r.role)).toEqual(['AVATAR_IDENTITY_REFERENCE', 'AVATAR_IDENTITY_REFERENCE', 'AVATAR_IDENTITY_REFERENCE']);
      expect(refs.map((r) => r.storageKey)).toEqual(row.photos.map((p) => p.storageKey));

      await processJob(row.pendingJobId!);
      const [listed] = await avatars.list(selfUser);
      expect(listed).toMatchObject({ id: created.id, kind: 'self', status: 'ready', notes: 'round glasses' });
      expect(listed!.photos).toHaveLength(3);
    });

    it('allows only one per account', async () => {
      await expect(avatars.createSelf(selfUser, await selfInput())).rejects.toThrow(/already have your own avatar/);
    });

    it('asks "this is me" for every generation that uses it', async () => {
      await expect(personJob(selfId)).rejects.toThrow(/Confirm that this avatar is you/);
      const job = await personJob(selfId, true);
      const item = await db.generationItem.findFirstOrThrow({ where: { jobId: job.id } });
      const identity = (item.references as { role: string }[]).filter((r) => r.role === 'AVATAR_IDENTITY_REFERENCE');
      expect(identity.length).toBeGreaterThanOrEqual(2); // the portrait plus own photos
    });

    it('deletes the photos and portrait for good', async () => {
      const row = await db.avatar.findUniqueOrThrow({ where: { id: selfId }, include: { photos: true } });
      await avatars.remove(selfUser, selfId);
      expect(await db.avatar.findUnique({ where: { id: selfId } })).toBeNull();
      expect(await db.avatarPhoto.count({ where: { avatarId: selfId } })).toBe(0);

      const [message] = await db.$queryRaw<{ payload: MediaJob }[]>`SELECT payload FROM outbox_events WHERE payload->>'type' = 'purge-objects' AND payload->>'userId' = ${selfUser}`;
      expect(message).toBeDefined();
      const job = message!.payload as Extract<MediaJob, { type: 'purge-objects' }>;
      const purge = new MediaPurgeProcessor(db, storage, null, [], createLogger({ service: 'test', level: 'silent' }));
      await purge.purgeObjects(job.userId, job.keys, job.avatarAssetIds);
      for (const photo of row.photos) {
        expect(await storage.exists(photo.storageKey)).toBe(false);
        expect(await storage.exists(photo.thumbKey)).toBe(false);
      }
      expect(await db.mediaAsset.findUnique({ where: { id: row.portraitAssetId! } })).toBeNull();
    });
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
