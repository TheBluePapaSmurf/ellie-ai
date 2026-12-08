/** Integration tests (PostgreSQL, `pnpm test:int`): product list search + paging. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newId } from '@ellie/core';
import { createPrismaClient, type DbClient } from '@ellie/db';
import { PrismaProductRepository } from '../server/prisma-product.repository';

const RUN = Boolean(process.env.RUN_DB_TESTS && process.env.DATABASE_URL);

describe.runIf(RUN)('product list search (PostgreSQL)', () => {
  let db: DbClient;
  let repo: PrismaProductRepository;
  const user = `test-${newId()}`;
  const other = `test-${newId()}`;

  const add = (userId: string, name: string, brand: string, tiktokProductId: string | null = null) =>
    repo.create({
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

  beforeAll(async () => {
    db = createPrismaClient(process.env.DATABASE_URL!, { poolSize: 2 });
    repo = new PrismaProductRepository(db);
    await add(user, 'Matcha Whisk Set, bamboo, 100 prongs', 'Kiyomi Tea');
    await add(user, 'Ontharingsset IPL', 'defatus.nl', '1729384756102938');
    await add(user, 'Thermosfles 500 ml', 'Kiyomi Tea');
    await add(other, 'Matcha Whisk Set', 'Someone Else');
  });

  afterAll(async () => {
    await db.product.deleteMany({ where: { userId: { in: [user, other] } } });
    await db.$disconnect();
  });

  const names = async (search?: string) =>
    (await repo.listByUser(user, { limit: 10, after: null, search })).map((p) => p.name);

  it('finds part of a name, case-insensitively, only among the user\'s own products', async () => {
    expect(await names('whisk')).toEqual(['Matcha Whisk Set, bamboo, 100 prongs']);
  });

  it('finds by brand and by (part of) the TikTok product id', async () => {
    expect(await names('kiyomi')).toEqual(['Thermosfles 500 ml', 'Matcha Whisk Set, bamboo, 100 prongs']);
    expect(await names('29384756')).toEqual(['Ontharingsset IPL']);
  });

  it('pages through search results with the cursor', async () => {
    const first = await repo.listByUser(user, { limit: 1, after: null, search: 'kiyomi' });
    const last = first[0]!;
    const next = await repo.listByUser(user, {
      limit: 5,
      after: { createdAt: last.createdAt.toISOString(), id: last.id },
      search: 'kiyomi',
    });
    expect(next.map((p) => p.name)).toEqual(['Matcha Whisk Set, bamboo, 100 prongs']);
  });

  it('returns everything without a search', async () => {
    expect(await names()).toHaveLength(3);
  });
});
