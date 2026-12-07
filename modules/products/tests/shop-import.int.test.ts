/** Integration tests (PostgreSQL, `pnpm test:int`): the TikTok Shop import against a fake shop. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { solidPng } from '@ellie/ai-providers';
import { ConflictError, newId } from '@ellie/core';
import { createPrismaClient, type DbClient } from '@ellie/db';
import type { ShopCatalog, ShopProductLookup, ShopProductPage } from '@ellie/mod-shop-connections/contracts';
import { createLogger } from '@ellie/observability';
import { InMemoryStorage } from '@ellie/storage';
import { PRODUCTS_TOPIC, type ShowcaseProductPayload } from '../contracts';
import { readSnapshot } from '../domain/shop-import';
import { PrismaProductRepository } from '../server/prisma-product.repository';
import { ShopImportRunner } from '../server/shop-import-runner';
import { ShopImportStore, ShopImports } from '../server/shop-imports';
import { ShopProductSync } from '../server/shop-product-sync';
import { ShowcaseCatalog, ShowcaseReceiver } from '../server/showcase';

const RUN = Boolean(process.env.RUN_DB_TESTS && process.env.DATABASE_URL);
const logger = createLogger({ service: 'test', level: 'silent' });

interface FakeProduct {
  title: string;
  brand: string | null;
  description: string;
  priceCents: number;
  shades: number[];
}

/** The seller's shop: two products per page; `outage` makes the list call fail. */
class FakeShop implements ShopCatalog {
  products = new Map<string, FakeProduct>([
    ['1729000000000000001', { title: 'Glow Serum 30ml', brand: 'Demo Skin', description: 'Vitamin C serum.', priceCents: 2495, shades: [10, 20, 30] }],
    ['1729000000000000002', { title: 'Bamboo Brush', brand: null, description: 'Soft pins.', priceCents: 1250, shades: [40] }],
    ['1729000000000000003', { title: 'Pillow Spray', brand: 'Demo Sleep', description: 'Lavender.', priceCents: 995, shades: [50, 60] }],
  ]);
  outage: 'unavailable' | 'reconnect' | null = null;

  async listProducts(_userId: string, pageToken: string | null): Promise<ShopProductPage> {
    if (this.outage) return { kind: this.outage };
    const ids = [...this.products.keys()];
    const start = pageToken ? Number(pageToken) : 0;
    const next = start + 2 < ids.length ? String(start + 2) : null;
    return { kind: 'page', products: ids.slice(start, start + 2).map((productId) => ({ productId, updatedAt: null })), nextPageToken: next };
  }

  async findProduct(_userId: string, productId: string, options: { maxImages: number }): Promise<ShopProductLookup> {
    const p = this.products.get(productId);
    if (!p) return { kind: 'not-in-shop' };
    return {
      kind: 'found',
      product: {
        productId,
        title: p.title,
        description: p.description,
        brand: p.brand,
        shopName: 'Demo Shop',
        regularPriceCents: p.priceCents,
        images: p.shades.slice(0, options.maxImages).map((shade) => ({ data: solidPng(800, 800, [shade, 100, 100]), contentType: 'image/png', width: 800, height: 800 })),
      },
    };
  }
}

describe.runIf(RUN)('TikTok Shop import (PostgreSQL)', () => {
  let db: DbClient;
  let repo: PrismaProductRepository;
  let store: ShopImportStore;
  let imports: ShopImports;
  let runner: ShopImportRunner;
  const storage = new InMemoryStorage();
  const shop = new FakeShop();
  const user = `test-${newId()}`;
  const creator = `test-${newId()}`;
  let receiver: ShowcaseReceiver;
  /** TikTok's image CDN: a PNG per URL; anything else would be a bug (the catalog only asks CDN hosts). */
  const cdnFetch = (async (url: string) => {
    expect(new URL(url).hostname.endsWith('.tiktokcdn-eu.com')).toBe(true);
    return new Response(new Uint8Array(solidPng(800, 800, [120, 80, 40])), { headers: { 'content-type': 'image/png' } });
  }) as unknown as typeof fetch;

  /** Starts an import and runs the worker side once, like the queue would. */
  const importOnce = async () => {
    const started = await imports.start(user);
    await runner.run(started.id);
    return (await imports.latest(user))!;
  };
  const productsOf = () =>
    db.product.findMany({ where: { userId: user, deletedAt: null }, include: { images: { orderBy: { position: 'asc' } } }, orderBy: { tiktokProductId: 'asc' } });

  beforeAll(() => {
    db = createPrismaClient(process.env.DATABASE_URL!, { poolSize: 2 });
    repo = new PrismaProductRepository(db);
    store = new ShopImportStore(db);
    const sync = new ShopProductSync({ repo, storage, catalog: shop, logger });
    const showcase = new ShowcaseCatalog(db, cdnFetch);
    const showcaseSync = new ShopProductSync({ repo, storage, catalog: showcase, logger });
    imports = new ShopImports(store, { shop: sync, showcase: showcaseSync });
    runner = new ShopImportRunner({ store, sources: { shop: { sync, catalog: shop }, showcase: { sync: showcaseSync, catalog: showcase } }, logger });
    receiver = new ShowcaseReceiver(db, store);
  });

  afterAll(async () => {
    await db.product.deleteMany({ where: { userId: { in: [user, creator] } } });
    await db.productImport.deleteMany({ where: { userId: { in: [user, creator] } } });
    await db.showcaseProduct.deleteMany({ where: { userId: creator } });
    // Separate test database: nothing else relays these.
    await db.outboxEvent.deleteMany({ where: { topic: PRODUCTS_TOPIC } });
    await db.$disconnect();
  });

  it('queues one import at a time, with its outbox message in the same transaction', async () => {
    const started = await imports.start(user);
    expect(started.status).toBe('queued');
    expect(await db.outboxEvent.count({ where: { topic: PRODUCTS_TOPIC, dedupeKey: `product-import-${started.id}-0` } })).toBe(1);
    await expect(imports.start(user)).rejects.toBeInstanceOf(ConflictError);
    await runner.run(started.id);
    expect((await imports.latest(user))!.status).toBe('done');
  });

  it('imported every product with its standard price, all photos, description and brand', async () => {
    const products = await productsOf();
    expect(products.map((p) => [p.name, p.brand, p.priceCents, p.images.length])).toEqual([
      ['Glow Serum 30ml', 'Demo Skin', 2495, 3],
      ['Bamboo Brush', 'Demo Shop', 1250, 1],
      ['Pillow Spray', 'Demo Sleep', 995, 2],
    ]);
    expect(products[0]!.description).toBe('Vitamin C serum.');
    expect(products.every((p) => p.importedAt !== null)).toBe(true);
    // Photos went through the normal ingest: original + thumbnail stored, uploads cleaned up.
    for (const image of products[0]!.images) {
      await expect(storage.getObject(image.storageKey)).resolves.toBeInstanceOf(Buffer);
      await expect(storage.getObject(image.thumbKey)).resolves.toBeInstanceOf(Buffer);
    }
    expect(readSnapshot(products[0]!.shopSnapshot)).toMatchObject({ name: 'Glow Serum 30ml', imageIds: products[0]!.images.map((i) => i.id) });
  });

  it('is idempotent: importing again changes nothing and adds no duplicates', async () => {
    const result = await importOnce();
    expect(result).toMatchObject({ status: 'done', created: 0, updated: 0, unchanged: 3, conflicts: [] });
    expect(await productsOf()).toHaveLength(3);
  });

  it('follows the shop where the seller didn’t edit, and asks where they did', async () => {
    const [serum, brush] = await productsOf();
    await repo.update(serum!.id, { name: 'My serum' });
    shop.products.get('1729000000000000001')!.title = 'Glow Serum 50ml';
    shop.products.get('1729000000000000002')!.priceCents = 1495;
    shop.products.get('1729000000000000002')!.shades = [41, 42];

    const result = await importOnce();
    expect(result).toMatchObject({ status: 'done', created: 0, updated: 1, unchanged: 2 });
    expect(result.conflicts).toEqual([
      { productId: serum!.id, productName: 'My serum', fields: [{ field: 'name', current: 'My serum', shop: 'Glow Serum 50ml' }] },
    ]);
    const after = await productsOf();
    expect(after[0]!.name).toBe('My serum');
    expect(after[1]!.priceCents).toBe(1495);
    expect(after[1]!.images.map((i) => i.id)).not.toContain(brush!.images[0]!.id);
    expect(after[1]!.images).toHaveLength(2);
    // The replaced photo's objects are gone.
    await new Promise((resolve) => setTimeout(resolve, 20));
    await expect(storage.getObject(brush!.images[0]!.storageKey)).rejects.toThrow();

    // The seller takes the shop's name: applied, conflict gone, and not asked again next time.
    const settled = await imports.resolve(user, result.id, { productId: serum!.id, useShop: ['name'] });
    expect(settled.conflicts).toEqual([]);
    expect((await productsOf())[0]!.name).toBe('Glow Serum 50ml');
    expect((await importOnce()).conflicts).toEqual([]);
  });

  it('keeps the seller’s version when they decline, without asking again', async () => {
    const [serum] = await productsOf();
    await repo.update(serum!.id, { description: 'My own words.' });
    shop.products.get('1729000000000000001')!.description = 'Now with 20% vitamin C.';
    const result = await importOnce();
    expect(result.conflicts).toHaveLength(1);
    await imports.resolve(user, result.id, { productId: serum!.id, useShop: [] });
    expect((await productsOf())[0]!.description).toBe('My own words.');
    expect((await importOnce()).conflicts).toEqual([]);
  });

  it('allows one live product per shop product', async () => {
    const [serum] = await productsOf();
    await expect(
      repo.create({ id: newId(), userId: user, name: 'Copy', brand: 'X', description: null, priceCents: null, brandStyle: null, tiktokProductId: serum!.tiktokProductId, images: [] }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('retries a shop outage later through the outbox, and stops for a lost connection', async () => {
    shop.outage = 'unavailable';
    const started = await imports.start(user);
    await runner.run(started.id);
    const row = (await store.find(started.id))!;
    expect(row).toMatchObject({ status: 'running', attempts: 1 });
    const retry = await db.outboxEvent.findFirst({ where: { dedupeKey: `product-import-${started.id}-1` } });
    expect(retry!.availableAt.getTime()).toBeGreaterThan(Date.now());

    shop.outage = 'reconnect';
    await runner.run(started.id);
    expect(await imports.latest(user)).toMatchObject({ status: 'failed', error: 'reconnect' });
    shop.outage = null;
  });

  describe('showcase (read by the extension)', () => {
    const cdn = (name: string) => ({ uri: `tos-alisg-i/${name}`, url: `https://p16-oec-general.tiktokcdn-eu.com/tos-alisg-i/${name}~tplv-resize-jpeg:300:300.jpeg?t=1` });
    const shoes: ShowcaseProductPayload = { productId: '1729971075215759363', title: 'Mary Jane-schoenen', priceCents: 3297, shopName: 'Shoe Shop', images: [cdn('a'), cdn('b'), { uri: 'x', url: 'https://evil.example/x.jpg' }] };
    const jumpsuit: ShowcaseProductPayload = { productId: '1729912502147651670', title: 'Pluche jumpsuit', priceCents: 3161, shopName: null, images: [cdn('c')] };

    const read = async (batches: ShowcaseProductPayload[][]) => {
      const syncId = newId();
      let last = null;
      for (const [i, products] of batches.entries()) last = await receiver.receive(creator, { syncId, products, final: i === batches.length - 1 });
      await runner.run(last!.import!.id);
      return (await imports.latest(creator))!;
    };

    it('imports the showcase through the shop pipeline: name, shop as brand, price, CDN photos, product id', async () => {
      const done = await read([[shoes], [jumpsuit]]);
      expect(done).toMatchObject({ source: 'showcase', status: 'done', created: 2 });
      const products = await db.product.findMany({ where: { userId: creator }, include: { images: true }, orderBy: { tiktokProductId: 'asc' } });
      expect(products.map((p) => [p.tiktokProductId, p.name, p.brand, p.priceCents, p.images.length])).toEqual([
        ['1729912502147651670', 'Pluche jumpsuit', 'TikTok Shop', 3161, 1],
        ['1729971075215759363', 'Mary Jane-schoenen', 'Shoe Shop', 3297, 2],
      ]);
    });

    it('skips unchanged products (new photo links alone are no change) and drops products that left the showcase', async () => {
      const again = await read([[{ ...shoes, images: shoes.images.map((i) => ({ ...i, url: i.url.replace('t=1', 't=2') })) }]]);
      expect(again).toMatchObject({ status: 'done', created: 0, updated: 0, unchanged: 1 });
      expect((await db.showcaseProduct.findMany({ where: { userId: creator } })).map((r) => r.tiktokProductId)).toEqual([shoes.productId]);
      // The Ellie product of the jumpsuit stays: the seller may still want it.
      expect(await db.product.count({ where: { userId: creator, deletedAt: null } })).toBe(2);
    });

    it('follows a new price where the seller didn’t edit', async () => {
      const done = await read([[{ ...shoes, priceCents: 2999 }]]);
      expect(done).toMatchObject({ updated: 1 });
      expect((await db.product.findFirstOrThrow({ where: { userId: creator, tiktokProductId: shoes.productId } })).priceCents).toBe(2999);
    });
  });
});
