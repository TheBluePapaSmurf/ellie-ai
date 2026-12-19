import { describe, expect, it } from 'vitest';
import { ConflictError, NotFoundError, ValidationError } from '@ellie/core';
import { ProductListsService } from '../api/product-lists.service';
import { ChangeListProductsInput, MAX_LIST_PRODUCTS, MAX_PRODUCT_LISTS } from '../contracts';
import type { ProductListRecord, ProductListRepository } from '../domain/ports';
import { sameListName } from '../domain/product-query';

/** In-memory lists; every product id counts as one of the owner's live products. */
class FakeLists implements ProductListRepository {
  readonly rows: { id: string; userId: string; name: string; products: Set<string>; updatedAt: Date }[] = [];
  private record(row: FakeLists['rows'][number]): ProductListRecord {
    return { id: row.id, name: row.name, productCount: row.products.size, updatedAt: row.updatedAt };
  }
  private own(userId: string, listId: string) {
    return this.rows.find((r) => r.id === listId && r.userId === userId);
  }
  async list(userId: string) {
    return this.rows.filter((r) => r.userId === userId).map((r) => this.record(r));
  }
  async find(userId: string, listId: string) {
    const row = this.own(userId, listId);
    return row ? this.record(row) : null;
  }
  async countLists(userId: string) {
    return this.rows.filter((r) => r.userId === userId).length;
  }
  async create(list: { id: string; userId: string; name: string }) {
    if (this.rows.some((r) => r.userId === list.userId && sameListName(r.name, list.name))) return 'duplicate' as const;
    const row = { ...list, products: new Set<string>(), updatedAt: new Date() };
    this.rows.push(row);
    return this.record(row);
  }
  async rename(userId: string, listId: string, name: string) {
    const row = this.own(userId, listId);
    if (!row) return null;
    if (this.rows.some((r) => r !== row && r.userId === userId && sameListName(r.name, name))) return 'duplicate' as const;
    row.name = name;
    return this.record(row);
  }
  async delete(userId: string, listId: string) {
    const index = this.rows.findIndex((r) => r.id === listId && r.userId === userId);
    if (index < 0) return false;
    this.rows.splice(index, 1);
    return true;
  }
  async changeProducts(userId: string, listId: string, change: { add: readonly string[]; remove: readonly string[] }) {
    const row = this.own(userId, listId);
    if (!row) return null;
    change.remove.forEach((id) => row.products.delete(id));
    change.add.forEach((id) => row.products.add(id));
    return this.record(row);
  }
}

const id = (n: number) => `0193b6a2-7c1e-7d2a-9f3e-${String(n).padStart(12, '0')}`;

describe('ProductListsService', () => {
  it('creates a list with the chosen products and refuses a name the user already has', async () => {
    const service = new ProductListsService(new FakeLists());
    const list = await service.create('u1', { name: 'Sells well', productIds: [id(1), id(2), id(1)] });
    expect(list).toMatchObject({ name: 'Sells well', productCount: 2 });
    await expect(service.create('u1', { name: 'sells well', productIds: [] })).rejects.toBeInstanceOf(ConflictError);
    await expect(service.create('u2', { name: 'Sells well', productIds: [] })).resolves.toMatchObject({ productCount: 0 });
  });

  it('limits the number of lists per user', async () => {
    const lists = new FakeLists();
    const service = new ProductListsService(lists);
    for (let i = 0; i < MAX_PRODUCT_LISTS; i++) await service.create('u1', { name: `List ${i}`, productIds: [] });
    await expect(service.create('u1', { name: 'One more', productIds: [] })).rejects.toBeInstanceOf(ValidationError);
  });

  it('treats someone else\'s list as not found', async () => {
    const service = new ProductListsService(new FakeLists());
    const list = await service.create('u1', { name: 'Mine', productIds: [] });
    await expect(service.rename('u2', list.id, { name: 'Theirs' })).rejects.toBeInstanceOf(NotFoundError);
    await expect(service.remove('u2', list.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(service.changeProducts('u2', list.id, { add: [id(1)], remove: [] })).rejects.toBeInstanceOf(NotFoundError);
  });

  it('adds and removes in one change; an id in both lists is added', async () => {
    const service = new ProductListsService(new FakeLists());
    const list = await service.create('u1', { name: 'Mix', productIds: [id(1), id(2)] });
    const changed = await service.changeProducts('u1', list.id, { add: [id(3)], remove: [id(1), id(3)] });
    expect(changed.productCount).toBe(2);
  });

  it('refuses adding beyond the list size', async () => {
    const lists = new FakeLists();
    const service = new ProductListsService(lists);
    const list = await service.create('u1', { name: 'Full', productIds: [] });
    lists.rows[0]!.products = new Set(Array.from({ length: MAX_LIST_PRODUCTS }, (_, i) => `x${i}`));
    await expect(service.changeProducts('u1', list.id, { add: [id(1)], remove: [] })).rejects.toBeInstanceOf(ValidationError);
    // Making room in the same change is fine.
    await expect(service.changeProducts('u1', list.id, { add: [id(1)], remove: ['x0'] })).resolves.toMatchObject({ productCount: MAX_LIST_PRODUCTS });
  });

  it('refuses an empty change at the contract', () => {
    expect(ChangeListProductsInput.safeParse({}).success).toBe(false);
    expect(ChangeListProductsInput.safeParse({ add: [id(1)] }).success).toBe(true);
  });
});
