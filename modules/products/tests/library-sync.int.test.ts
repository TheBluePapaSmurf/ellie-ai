/** Integration tests (PostgreSQL, `pnpm test:int`): the shared product library of custom plans. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { solidPng } from '@ellie/ai-providers';
import { newId } from '@ellie/core';
import { createPrismaClient, type DbClient } from '@ellie/db';
import { createLogger } from '@ellie/observability';
import { InMemoryStorage } from '@ellie/storage';
import { PRODUCTS_TOPIC } from '../contracts';
import { productImageKeys } from '../domain/image-plan';
import type { ProductImageRecord } from '../domain/ports';
import { PrismaProductRepository } from '../server/prisma-product.repository';
import { LibraryAssignmentListener, ProductLibrary } from '../server/product-library';

const RUN = Boolean(process.env.RUN_DB_TESTS && process.env.DATABASE_URL);
const logger = createLogger({ service: 'test', level: 'silent' });

describe.runIf(RUN)('shared product library (PostgreSQL)', () => {
  let db: DbClient;
  let repo: PrismaProductRepository;
  let library: ProductLibrary;
  const storage = new InMemoryStorage();
  const admin = `test-admin-${newId()}`;
  const b = `test-b-${newId()}`;
  const c = `test-c-${newId()}`;
  const members = new Map<string, string[]>([[admin, [b, c]]]);
  const users = [admin, b, c];

  /** A product of `userId` with `shades.length` stored photos. */
  const addProduct = async (userId: string, name: string, shades: number[], extra: { priceCents?: number; tiktokProductId?: string } = {}) => {
    const id = newId();
    const images: ProductImageRecord[] = [];
    for (const [position, shade] of shades.entries()) {
      const imageId = newId();
      const keys = productImageKeys(userId, id, imageId, 'png');
      const data = solidPng(600, 600, [shade, 90, 90]);
      await storage.putObject(keys.original, data, { contentType: 'image/png' });
      await storage.putObject(keys.thumb, data, { contentType: 'image/webp' });
      images.push({ id: imageId, position, storageKey: keys.original, thumbKey: keys.thumb, contentType: 'image/png', width: 600, height: 600, sizeBytes: data.length });
    }
    return repo.create({ id, userId, name, brand: 'Lumi', description: `${name} description`, priceCents: extra.priceCents ?? 1995, brandStyle: null, tiktokProductId: extra.tiktokProductId ?? null, images });
  };
  const libraryOf = (userId: string) =>
    db.product.findMany({
      where: { userId, deletedAt: null },
      include: { images: { orderBy: { position: 'asc' } } },
      orderBy: { createdAt: 'asc' },
    });
  const sync = () => library.syncSource(admin);

  beforeAll(() => {
    db = createPrismaClient(process.env.DATABASE_URL!, { poolSize: 2 });
    repo = new PrismaProductRepository(db);
    library = new ProductLibrary({
      db,
      repo,
      storage,
      members: { membersOf: async (id) => members.get(id) ?? [], libraryAdmins: async () => [...members.keys()] },
      logger,
    });
  });

  afterAll(async () => {
    await db.product.deleteMany({ where: { userId: { in: users } } });
    await db.outboxEvent.deleteMany({ where: { topic: PRODUCTS_TOPIC } });
    await db.$disconnect();
  });

  it('gives every member their own copy of the admin’s products, photos included', async () => {
    await addProduct(admin, 'Glow Serum', [10, 20], { tiktokProductId: '1729000000000000001' });
    await addProduct(admin, 'Night Cream', [30]);
    expect(await sync()).toMatchObject({ created: 4, failed: 0 });

    for (const member of [b, c]) {
      const copies = await libraryOf(member);
      expect(copies.map((p) => [p.name, p.priceCents, p.images.length])).toEqual([
        ['Glow Serum', 1995, 2],
        ['Night Cream', 1995, 1],
      ]);
      expect(copies[0]!.tiktokProductId).toBe('1729000000000000001');
      // Own rows and own objects: nothing is shared with the admin or the other member.
      for (const image of copies.flatMap((p) => p.images)) {
        expect(image.storageKey.startsWith(`users/${member}/`)).toBe(true);
        await expect(storage.getObject(image.storageKey)).resolves.toBeInstanceOf(Buffer);
        await expect(storage.getObject(image.thumbKey)).resolves.toBeInstanceOf(Buffer);
      }
    }
  });

  it('is idempotent: a second sync changes nothing', async () => {
    expect(await sync()).toEqual({ created: 0, updated: 0, removed: 0, failed: 0 });
    expect(await libraryOf(b)).toHaveLength(2);
  });

  it('keeps one member’s edits away from the other, and never undoes them', async () => {
    const [serumB] = await libraryOf(b);
    await repo.update(serumB!.id, { name: 'My serum' });
    const [serumAdmin] = await libraryOf(admin);
    await repo.update(serumAdmin!.id, { name: 'Glow Serum 50ml', priceCents: 2495 });
    await sync();

    const [afterB] = await libraryOf(b);
    const [afterC] = await libraryOf(c);
    expect([afterB!.name, afterB!.priceCents]).toEqual(['My serum', 2495]);
    expect([afterC!.name, afterC!.priceCents]).toEqual(['Glow Serum 50ml', 2495]);
  });

  it('adds the admin’s new products and follows new photos where the member kept the old ones', async () => {
    await addProduct(admin, 'Pillow Spray', [50]);
    const [, creamAdmin] = await libraryOf(admin);
    const extra = await addProduct(admin, 'tmp', [60, 70]);
    // Move the extra photos onto the cream (a photo change on the admin's product).
    await db.productImage.updateMany({ where: { productId: extra.id }, data: { productId: creamAdmin!.id } });
    await repo.softDelete(admin, extra.id);
    const [, creamB] = await libraryOf(b);
    const oldKey = creamB!.images[0]!.storageKey;

    await sync();
    const library = await libraryOf(b);
    expect(library.map((p) => p.name)).toEqual(['My serum', 'Night Cream', 'Pillow Spray']);
    expect(library[1]!.images).toHaveLength(3);
    await new Promise((resolve) => setTimeout(resolve, 20));
    await expect(storage.getObject(oldKey)).rejects.toThrow();
  });

  it('never brings back a copy the member deleted, and removes only untouched copies with their source', async () => {
    const [, creamC, sprayC] = await libraryOf(c);
    await repo.softDelete(c, sprayC!.id);
    await sync();
    expect((await libraryOf(c)).map((p) => p.name)).toEqual(['Glow Serum 50ml', 'Night Cream']);

    // The admin deletes the serum: C's untouched copy goes, B's edited copy stays.
    const [serumAdmin] = await libraryOf(admin);
    await repo.softDelete(admin, serumAdmin!.id);
    expect(await sync()).toMatchObject({ removed: 1 });
    expect((await libraryOf(c)).map((p) => p.id)).toEqual([creamC!.id]);
    expect((await libraryOf(b)).map((p) => p.name)).toContain('My serum');
  });

  it('copies without the TikTok id when the member already has their own product with it', async () => {
    const d = `test-d-${newId()}`;
    users.push(d);
    members.set(admin, [b, c, d]);
    await addProduct(d, 'Own pillow spray', [80], { tiktokProductId: '1729000000000000009' });
    await addProduct(admin, 'Linked mist', [90], { tiktokProductId: '1729000000000000009' });
    await library.syncSource(admin, d);
    const copy = (await libraryOf(d)).find((p) => p.name === 'Linked mist');
    expect(copy?.tiktokProductId).toBeNull();
    expect(await library.syncSource(admin, d)).toMatchObject({ created: 0, updated: 0, failed: 0 });
  });

  it('queues a debounced sync for a newly assigned member', async () => {
    await new LibraryAssignmentListener(db).onAssigned(b, admin);
    await new LibraryAssignmentListener(db).onAssigned(b, admin);
    const queued = await db.outboxEvent.findMany({ where: { topic: PRODUCTS_TOPIC, dedupeKey: { startsWith: `library-sync-${admin}-${b}-` } } });
    expect(queued).toHaveLength(1);
    expect(queued[0]!.payload).toEqual({ type: 'library-sync', sourceUserId: admin, memberId: b });
    expect(queued[0]!.availableAt.getTime()).toBeGreaterThan(Date.now());
  });
});
