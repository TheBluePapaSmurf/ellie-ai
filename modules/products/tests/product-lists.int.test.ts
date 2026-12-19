/** Integration tests (PostgreSQL, `pnpm test:int`): product lists, bulk favourite and bulk delete. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newId } from '@ellie/core';
import { createPrismaClient, type DbClient } from '@ellie/db';
import type { ProductListRecord } from '../domain/ports';
import { PrismaProductListRepository } from '../server/prisma-product-list.repository';
import { PrismaProductRepository } from '../server/prisma-product.repository';

const RUN = Boolean(process.env.RUN_DB_TESTS && process.env.DATABASE_URL);

describe.runIf(RUN)('product lists + bulk actions (PostgreSQL)', () => {
  let db: DbClient;
  let products: PrismaProductRepository;
  let lists: PrismaProductListRepository;
  const user = `test-${newId()}`;
  const other = `test-${newId()}`;

  const product = async (userId: string, name: string) =>
    (
      await products.create({ id: newId(), userId, name, brand: 'Brand', description: null, priceCents: null, brandStyle: null, images: [] })
    ).id;
  const list = async (userId: string, name: string): Promise<ProductListRecord> => {
    const created = await lists.create({ id: newId(), userId, name });
    if (created === 'duplicate') throw new Error(`duplicate ${name}`);
    return created;
  };

  beforeAll(() => {
    db = createPrismaClient(process.env.DATABASE_URL!, { poolSize: 2 });
    products = new PrismaProductRepository(db);
    lists = new PrismaProductListRepository(db);
  });

  afterAll(async () => {
    await db.productList.deleteMany({ where: { userId: { in: [user, other] } } });
    await db.product.deleteMany({ where: { userId: { in: [user, other] } } });
    await db.$disconnect();
  });

  it('keeps list names unique per user, ignoring case; other users may reuse them', async () => {
    const first = await list(user, 'Sells well');
    expect(await lists.create({ id: newId(), userId: user, name: 'sells WELL' })).toBe('duplicate');
    expect(await lists.create({ id: newId(), userId: other, name: 'Sells well' })).not.toBe('duplicate');
    const second = await list(user, 'Summer');
    expect(await lists.rename(user, second.id, 'SELLS well')).toBe('duplicate');
    expect(await lists.rename(other, first.id, 'Hijacked')).toBeNull();
    expect((await lists.rename(user, second.id, 'Summer 2027'))!).toMatchObject({ name: 'Summer 2027' });
  });

  it('adds only the user\'s own live products, skips duplicates and removes', async () => {
    const a = await product(user, 'A');
    const b = await product(user, 'B');
    const deleted = await product(user, 'Gone');
    await products.softDeleteMany(user, [deleted]);
    const foreign = await product(other, 'Foreign');
    const target = await list(user, 'Mixed');

    const added = await lists.changeProducts(user, target.id, { add: [a, b, a, deleted, foreign], remove: [] });
    expect(added!.productCount).toBe(2);
    const again = await lists.changeProducts(user, target.id, { add: [a], remove: [b] });
    expect(again!.productCount).toBe(1);
    expect(await lists.changeProducts(other, target.id, { add: [foreign], remove: [] })).toBeNull();
  });

  it('bulk delete soft-deletes only the owner\'s live products and drops them from every list', async () => {
    const a = await product(user, 'Bulk A');
    const b = await product(user, 'Bulk B');
    const keep = await product(user, 'Bulk keep');
    const foreign = await product(other, 'Bulk foreign');
    const one = await list(user, 'One');
    const two = await list(user, 'Two');
    await lists.changeProducts(user, one.id, { add: [a, b, keep], remove: [] });
    await lists.changeProducts(user, two.id, { add: [a], remove: [] });

    expect(await products.softDeleteMany(user, [a, b, foreign])).toBe(2);
    expect(await products.softDeleteMany(user, [a])).toBe(0);
    expect((await lists.find(user, one.id))!.productCount).toBe(1);
    expect((await lists.find(user, two.id))!.productCount).toBe(0);
    expect(await db.productListItem.count({ where: { productId: { in: [a, b] } } })).toBe(0);
    // Soft delete only: the rows stay for earlier generations; the other user's product is untouched.
    expect(await db.product.count({ where: { id: { in: [a, b] }, deletedAt: { not: null } } })).toBe(2);
    expect(await products.findOwned(other, foreign)).not.toBeNull();
  });

  it('bulk favourite changes only the owner\'s live products', async () => {
    const a = await product(user, 'Fav A');
    const b = await product(user, 'Fav B');
    const foreign = await product(other, 'Fav foreign');
    expect(await products.setFavoriteMany(user, [a, b, foreign], true)).toBe(2);
    expect((await products.findOwned(user, a))!.favorite).toBe(true);
    expect((await products.findOwned(other, foreign))!.favorite).toBe(false);
    expect(await products.setFavoriteMany(user, [a], false)).toBe(1);
    expect((await products.findOwned(user, a))!.favorite).toBe(false);
  });

  it('deleting a list keeps its products; only the owner can delete it', async () => {
    const a = await product(user, 'Stays');
    const doomed = await list(user, 'Doomed');
    await lists.changeProducts(user, doomed.id, { add: [a], remove: [] });
    expect(await lists.delete(other, doomed.id)).toBe(false);
    expect(await lists.delete(user, doomed.id)).toBe(true);
    expect(await products.findOwned(user, a)).not.toBeNull();
    expect((await lists.list(user)).map((l) => l.name)).not.toContain('Doomed');
  });
});
