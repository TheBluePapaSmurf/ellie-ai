/** Integration tests (PostgreSQL, `pnpm test:int`): product list search, filters, sorts + paging. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newId } from '@ellie/core';
import { createPrismaClient, type DbClient } from '@ellie/db';
import type { ProductListFilter } from '../domain/ports';
import { decodeProductCursor, searchTerms, toProductPage } from '../domain/product-query';
import { PrismaProductListRepository } from '../server/prisma-product-list.repository';
import { PrismaProductRepository } from '../server/prisma-product.repository';

const RUN = Boolean(process.env.RUN_DB_TESTS && process.env.DATABASE_URL);

type Filter = Partial<ProductListFilter> & { q?: string };

describe.runIf(RUN)('product list search (PostgreSQL)', () => {
  let db: DbClient;
  let repo: PrismaProductRepository;
  let lists: PrismaProductListRepository;
  const user = `test-${newId()}`;
  const other = `test-${newId()}`;
  const ids: Record<string, string> = {};

  const add = async (userId: string, name: string, brand: string, tiktokProductId: string | null = null) => {
    const product = await repo.create({
      id: newId(),
      userId,
      name,
      brand,
      description: null,
      priceCents: null,
      brandStyle: null,
      tiktokProductId,
      images: [],
    });
    if (userId === user) ids[name] = product.id;
    return product;
  };

  beforeAll(async () => {
    db = createPrismaClient(process.env.DATABASE_URL!, { poolSize: 2 });
    repo = new PrismaProductRepository(db);
    lists = new PrismaProductListRepository(db);
    await add(user, 'Matcha Whisk Set, bamboo, 100 prongs', 'Kiyomi Tea');
    await add(user, 'Ontharingsset IPL', 'defatus.nl', '1729384756102938');
    await add(user, 'Thermosfles 500 ml', 'Kiyomi Tea');
    await add(user, 'Badjas wafel', 'Cozy Home');
    await add(user, 'BAMBOE sokken', 'Cozy Home');
    await add(other, 'Matcha Whisk Set', 'Someone Else');
    await repo.setFavoriteMany(user, [ids['Thermosfles 500 ml']!, ids['Badjas wafel']!], true);
  });

  afterAll(async () => {
    await db.productList.deleteMany({ where: { userId: { in: [user, other] } } });
    await db.product.deleteMany({ where: { userId: { in: [user, other] } } });
    await db.$disconnect();
  });

  const page = ({ q, ...rest }: Filter = {}) =>
    repo.listByUser(user, { limit: 10, sort: 'newest', after: null, terms: searchTerms(q), ...rest });
  const names = async (filter: Filter = {}) => (await page(filter)).map((p) => p.name);

  it('finds part of a name, case-insensitively, only among the user\'s own products', async () => {
    expect(await names({ q: 'whisk' })).toEqual(['Matcha Whisk Set, bamboo, 100 prongs']);
  });

  it('finds by brand and by (part of) the TikTok product id', async () => {
    expect(await names({ q: 'kiyomi' })).toEqual(['Thermosfles 500 ml', 'Matcha Whisk Set, bamboo, 100 prongs']);
    expect(await names({ q: '29384756' })).toEqual(['Ontharingsset IPL']);
  });

  it('matches every word on its own, across name and brand', async () => {
    expect(await names({ q: 'matcha kiyomi' })).toEqual(['Matcha Whisk Set, bamboo, 100 prongs']);
    expect(await names({ q: 'kiyomi  500' })).toEqual(['Thermosfles 500 ml']);
    expect(await names({ q: 'matcha cozy' })).toEqual([]);
  });

  it('filters on favourites, brand and list, combined with search', async () => {
    expect(await names({ favorite: true })).toEqual(['Badjas wafel', 'Thermosfles 500 ml']);
    expect(await names({ brand: 'Cozy Home', q: 'bamboe' })).toEqual(['BAMBOE sokken']);
    expect(await names({ brand: 'Kiyomi Tea' })).toEqual(['Thermosfles 500 ml', 'Matcha Whisk Set, bamboo, 100 prongs']);
    expect(await names({ brand: 'Kiyomi Tea', favorite: true })).toEqual(['Thermosfles 500 ml']);

    const list = await lists.create({ id: newId(), userId: user, name: 'Sells well' });
    if (list === 'duplicate') throw new Error('unexpected duplicate');
    await lists.changeProducts(user, list.id, { add: [ids['Ontharingsset IPL']!, ids['Badjas wafel']!], remove: [] });
    expect(await names({ listId: list.id })).toEqual(['Badjas wafel', 'Ontharingsset IPL']);
    expect(await names({ listId: list.id, q: 'IPL' })).toEqual(['Ontharingsset IPL']);
  });

  it('sorts A–Z ignoring case and pages through it with a name cursor', async () => {
    const all = await names({ sort: 'name' });
    expect(all).toEqual(['Badjas wafel', 'BAMBOE sokken', 'Matcha Whisk Set, bamboo, 100 prongs', 'Ontharingsset IPL', 'Thermosfles 500 ml']);
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const rows = await page({ sort: 'name', limit: 3, after: decodeProductCursor(cursor ?? undefined, 'name') });
      const next = toProductPage(rows, 3, 'name');
      seen.push(...next.items.map((p) => p.name));
      cursor = next.nextCursor;
    } while (cursor);
    expect(seen).toEqual(all);
  });

  it('pages through search results with the newest-first cursor', async () => {
    const first = toProductPage(await page({ q: 'kiyomi', limit: 1 }), 1, 'newest');
    expect(first.items.map((p) => p.name)).toEqual(['Thermosfles 500 ml']);
    const next = await page({ q: 'kiyomi', after: decodeProductCursor(first.nextCursor!, 'newest') });
    expect(next.map((p) => p.name)).toEqual(['Matcha Whisk Set, bamboo, 100 prongs']);
  });

  it('lists the brands with their counts', async () => {
    const brands = await repo.listBrands(user);
    expect(brands).toHaveLength(3);
    expect(brands).toEqual(
      expect.arrayContaining([
        { brand: 'Cozy Home', count: 2 },
        { brand: 'defatus.nl', count: 1 },
        { brand: 'Kiyomi Tea', count: 2 },
      ]),
    );
  });

  it('returns everything without filters', async () => {
    expect(await names()).toHaveLength(5);
  });
});
