/** Integration test (PostgreSQL, `pnpm test:int`): example images are uploaded and linked idempotently. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newId } from '@ellie/core';
import { createPrismaClient, type DbClient } from '@ellie/db';
import { InMemoryStorage } from '@ellie/storage';
import { previewStorageKey, seedPresetPreviews } from '../server/preset-previews';

const RUN = Boolean(process.env.RUN_DB_TESTS && process.env.DATABASE_URL);

describe.runIf(RUN)('preset previews (PostgreSQL)', () => {
  let db: DbClient;
  const dir = mkdtempSync(join(tmpdir(), 'previews-'));
  const key = `test-${newId().slice(0, 8)}`;
  const storage = new InMemoryStorage();

  beforeAll(async () => {
    db = createPrismaClient(process.env.DATABASE_URL!, { poolSize: 2 });
    await db.promptPreset.createMany({
      data: [1, 2].map((version) => ({ id: newId(), category: 'styles', key, version, label: 'Test', promptFragment: 'x', tags: [] })),
    });
    mkdirSync(join(dir, 'styles'));
  });

  afterAll(async () => {
    await db.promptPreset.deleteMany({ where: { key } });
    await db.$disconnect();
    rmSync(dir, { recursive: true, force: true });
  });

  const keys = async () => (await db.promptPreset.findMany({ where: { key }, select: { previewImageKey: true } })).map((r) => r.previewImageKey);

  it('uploads the image once and links every version; a new image replaces the link', async () => {
    const first = Buffer.from('first image');
    writeFileSync(join(dir, 'styles', `${key}.webp`), first);
    await seedPresetPreviews(db, storage, dir);
    const firstKey = previewStorageKey('styles', key, first);
    expect(await keys()).toEqual([firstKey, firstKey]);
    expect(await storage.exists(firstKey)).toBe(true);

    expect(await seedPresetPreviews(db, storage, dir)).toMatchObject({ uploaded: 0 });

    const second = Buffer.from('regenerated image');
    writeFileSync(join(dir, 'styles', `${key}.webp`), second);
    await seedPresetPreviews(db, storage, dir);
    expect(await keys()).toEqual([previewStorageKey('styles', key, second), previewStorageKey('styles', key, second)]);
  });

  it('leaves a preview that was set by hand alone', async () => {
    await db.promptPreset.updateMany({ where: { key }, data: { previewImageKey: 'custom/by-admin.webp' } });
    await seedPresetPreviews(db, storage, dir);
    expect(await keys()).toEqual(['custom/by-admin.webp', 'custom/by-admin.webp']);
  });
});
