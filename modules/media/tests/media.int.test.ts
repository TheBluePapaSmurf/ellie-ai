/** Integration tests against the local PostgreSQL (run with `pnpm test:int`). */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { solidPng } from '@ellie/ai-providers';
import { InMemoryCache, NotFoundError, newId } from '@ellie/core';
import { createPrismaClient, type DbClient } from '@ellie/db';
import { createLogger } from '@ellie/observability';
import { CachedUrlSigner, InMemoryStorage } from '@ellie/storage';
import { MediaExportProcessor } from '../server/media-export-processor';
import { MediaLibrary } from '../server/media-library';
import { PrismaMediaAssetWriter } from '../server/media-asset-writer';

const RUN = Boolean(process.env.RUN_DB_TESTS && process.env.DATABASE_URL);

describe.runIf(RUN)('media library (PostgreSQL)', () => {
  let db: DbClient;
  let library: MediaLibrary;
  let writer: PrismaMediaAssetWriter;
  const storage = new InMemoryStorage();
  const user = `test-${newId()}`;
  const other = `test-${newId()}`;
  const productA = newId();
  const ids: string[] = [];

  const save = (userId: string, productId: string, rgb: [number, number, number]) =>
    writer.saveGeneratedImage({
      userId,
      generationItemId: newId(),
      generationJobId: newId(),
      productId,
      templateId: 'product-only',
      modelKey: 'fake',
      image: { mimeType: 'image/png', data: solidPng(90, 160, rgb) },
    });

  beforeAll(async () => {
    db = createPrismaClient(process.env.DATABASE_URL!, { poolSize: 2 });
    const urls = new CachedUrlSigner(storage, new InMemoryCache());
    library = new MediaLibrary(db, storage, urls);
    writer = new PrismaMediaAssetWriter(db, storage, urls);
    for (let i = 0; i < 5; i++) ids.push((await save(user, i < 3 ? productA : newId(), [i * 40, 80, 120])).id);
    await save(other, productA, [0, 0, 0]);
  });

  afterAll(async () => {
    await db.$executeRaw`DELETE FROM outbox_events WHERE payload->>'exportId' IN (SELECT id::text FROM media_exports WHERE user_id = ${user})`;
    await db.mediaExport.deleteMany({ where: { userId: { in: [user, other] } } });
    await db.mediaAsset.deleteMany({ where: { userId: { in: [user, other] } } });
    await db.$disconnect();
  });

  it('pages newest first with a stable cursor, only the owner’s images', async () => {
    const first = await library.list(user, { limit: 2, period: 'all' });
    const second = await library.list(user, { limit: 2, period: 'all', cursor: first.nextCursor! });
    const third = await library.list(user, { limit: 2, period: 'all', cursor: second.nextCursor! });
    const seen = [...first.items, ...second.items, ...third.items].map((i) => i.id);
    expect(seen).toEqual([...ids].reverse());
    expect(third.nextCursor).toBeNull();
  });

  it('filters by product and period', async () => {
    expect((await library.list(user, { productId: productA, period: 'all' })).items).toHaveLength(3);
    expect((await library.list(user, { period: '7d' })).items).toHaveLength(5);
  });

  it('shows and downloads the edited version once there is one', async () => {
    await writer.setDisplayVersion(user, ids[0]!, { mimeType: 'image/png', data: solidPng(90, 160, [255, 255, 255]) });
    const detail = await library.get(user, ids[0]!);
    expect(detail.edited).toBe(true);
    expect(detail.downloadUrl).toContain('_edit');
    expect(detail.originalDownloadUrl).not.toContain('_edit');
    await writer.setDisplayVersion(user, ids[0]!, null);
    expect((await library.get(user, ids[0]!)).edited).toBe(false);
  });

  it('soft-deletes and never exposes other users’ images', async () => {
    await library.remove(user, ids[4]!);
    expect((await library.list(user, { period: 'all' })).items.map((i) => i.id)).not.toContain(ids[4]);
    await expect(library.get(other, ids[1]!)).rejects.toBeInstanceOf(NotFoundError);
    await expect(library.createExport(other, { assetIds: [ids[1]!] })).rejects.toBeInstanceOf(NotFoundError);
  });

  it('builds a zip export with every selected image', async () => {
    const created = await library.createExport(user, { assetIds: ids.slice(0, 3) });
    expect(created.status).toBe('queued');
    await new MediaExportProcessor(db, storage, createLogger({ service: 'test', level: 'silent' })).process(created.id);
    const ready = await library.getExport(user, created.id);
    expect(ready.status).toBe('ready');
    const row = await db.mediaExport.findUniqueOrThrow({ where: { id: created.id } });
    const zip = await storage.getObject(row.storageKey!);
    expect(zip.subarray(0, 2).toString()).toBe('PK');
    expect((zip.toString('latin1').match(/ellie-00\d-/g) ?? []).length).toBeGreaterThanOrEqual(3);
  });
});
