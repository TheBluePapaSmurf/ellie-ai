/** Integration tests (PostgreSQL, `pnpm test:int`): house-style detection with a fake text model. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { FakeTextAdapter, TextModelRegistry, solidPng } from '@ellie/ai-providers';
import { newId } from '@ellie/core';
import { createPrismaClient, type DbClient } from '@ellie/db';
import type { ModelSource, ModelSpec } from '@ellie/mod-models/contracts';
import { loadSeedModels } from '@ellie/mod-models/server';
import { BrandStyleAnalystV1 } from '@ellie/mod-prompt-engine/server';
import { createLogger } from '@ellie/observability';
import { InMemoryStorage } from '@ellie/storage';
import { BrandStyleService } from '../api/brand-style.service';
import { readBrandStyle } from '../domain/brand-style';
import { PrismaProductRepository } from '../server/prisma-product.repository';
import type { ProductLibrary } from '../server/product-library';

const RUN = Boolean(process.env.RUN_DB_TESTS && process.env.DATABASE_URL);
const textModel = loadSeedModels().find((m) => m.capabilities.includes('text'))! as ModelSpec;
const answer = {
  palette: { primary: '#2F5D3A', secondary: '#C9B27C', accent: '#D96C2C', text: '#1B1B1B', background: '#F3EEE3' },
  typography: { headline: 'elegant high-contrast serif', body: 'light humanist sans-serif' },
  graphicStyle: 'thin gold outlines, soft rounded corners',
  mood: 'premium, calm, Japanese minimal',
};

describe.runIf(RUN)('house style detection (PostgreSQL)', () => {
  let db: DbClient;
  let repo: PrismaProductRepository;
  const storage = new InMemoryStorage();
  const user = `test-${newId()}`;
  const respond = vi.fn(() => answer);

  const service = () =>
    new BrandStyleService(
      repo,
      storage,
      { get: async () => textModel, list: async () => [textModel] } satisfies ModelSource,
      new TextModelRegistry([], new FakeTextAdapter(respond)),
      new BrandStyleAnalystV1(),
      createLogger({ service: 'test', level: 'silent' }),
      { requestSync: async () => undefined } as unknown as ProductLibrary,
    );

  const newProduct = async () => {
    const id = newId();
    const key = `products/${id}/cover.png`;
    await storage.putObject(key, solidPng(200, 200, [47, 93, 58]), { contentType: 'image/png' });
    await repo.create({
      id,
      userId: user,
      name: 'Matcha Whisk Set',
      brand: 'Kiyomi Tea',
      description: null,
      priceCents: null,
      brandStyle: null,
      images: [{ id: newId(), position: 0, storageKey: key, thumbKey: key, contentType: 'image/png', width: 200, height: 200, sizeBytes: 100 }],
    });
    return id;
  };

  beforeAll(() => {
    db = createPrismaClient(process.env.DATABASE_URL!, { poolSize: 2 });
    repo = new PrismaProductRepository(db);
  });

  afterAll(async () => {
    await db.product.deleteMany({ where: { userId: user } });
    await db.$disconnect();
  });

  it('measures the colours, asks the text model and saves a detected style', async () => {
    const id = await newProduct();
    const style = await service().detect(user, id);
    expect(style).toMatchObject({ source: 'detected', mood: answer.mood });
    const request = respond.mock.calls.at(-1)! as unknown as [{ prompt: string; images: unknown[] }];
    expect(request[0].prompt).toContain('Measured product colours');
    expect(request[0].images).toHaveLength(1);
    expect(readBrandStyle((await repo.findOwned(user, id))!.brandStyle)?.palette.accent).toBe('#D96C2C');
  });

  it('never replaces a style the user edited, unless forced', async () => {
    const id = await newProduct();
    const edited = { ...answer, mood: 'my own words', source: 'edited' as const };
    await repo.update(id, { brandStyle: edited });
    const calls = respond.mock.calls.length;
    expect((await service().detect(user, id)).mood).toBe('my own words');
    expect(respond.mock.calls.length).toBe(calls);
    expect((await service().detect(user, id, { force: true })).source).toBe('detected');
  });

  it('ensure() detects once and then reuses the saved style', async () => {
    const id = await newProduct();
    const calls = respond.mock.calls.length;
    expect(await service().ensure(user, id)).toMatchObject({ source: 'detected' });
    expect(await service().ensure(user, id)).toMatchObject({ source: 'detected' });
    expect(respond.mock.calls.length).toBe(calls + 1);
    expect(await service().ensure('someone-else', id)).toBeNull();
  });
});
