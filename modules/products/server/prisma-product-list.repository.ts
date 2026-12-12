import { Prisma, type DbClient } from '@ellie/db';
import type { ProductListRecord, ProductListRepository } from '../domain/ports';

/** Counts only live products: a soft-deleted product leaves its lists, but older rows may linger. */
const LIST_SELECT = {
  id: true,
  name: true,
  updatedAt: true,
  _count: { select: { items: { where: { product: { deletedAt: null } } } } },
} as const;

type ListRow = { id: string; name: string; updatedAt: Date; _count: { items: number } };

const toRecord = (row: ListRow): ProductListRecord => ({ id: row.id, name: row.name, updatedAt: row.updatedAt, productCount: row._count.items });

const isDuplicate = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

export class PrismaProductListRepository implements ProductListRepository {
  constructor(private readonly db: DbClient) {}

  async list(userId: string): Promise<ProductListRecord[]> {
    const rows = await this.db.productList.findMany({ where: { userId }, orderBy: [{ name: 'asc' }, { id: 'asc' }], select: LIST_SELECT });
    return rows.map(toRecord);
  }

  async find(userId: string, listId: string): Promise<ProductListRecord | null> {
    const row = await this.db.productList.findFirst({ where: { id: listId, userId }, select: LIST_SELECT });
    return row ? toRecord(row) : null;
  }

  countLists(userId: string): Promise<number> {
    return this.db.productList.count({ where: { userId } });
  }

  async create(list: { id: string; userId: string; name: string }): Promise<ProductListRecord | 'duplicate'> {
    try {
      return toRecord(await this.db.productList.create({ data: list, select: LIST_SELECT }));
    } catch (error) {
      if (isDuplicate(error)) return 'duplicate';
      throw error;
    }
  }

  async rename(userId: string, listId: string, name: string): Promise<ProductListRecord | null | 'duplicate'> {
    try {
      const { count } = await this.db.productList.updateMany({ where: { id: listId, userId }, data: { name } });
      return count === 0 ? null : this.find(userId, listId);
    } catch (error) {
      if (isDuplicate(error)) return 'duplicate';
      throw error;
    }
  }

  async delete(userId: string, listId: string): Promise<boolean> {
    const { count } = await this.db.productList.deleteMany({ where: { id: listId, userId } });
    return count > 0;
  }

  async changeProducts(
    userId: string,
    listId: string,
    change: { add: readonly string[]; remove: readonly string[] },
  ): Promise<ProductListRecord | null> {
    return this.db.$transaction(async (tx) => {
      const owned = await tx.productList.findFirst({ where: { id: listId, userId }, select: { id: true } });
      if (!owned) return null;
      if (change.remove.length > 0) {
        await tx.productListItem.deleteMany({ where: { listId, productId: { in: [...change.remove] } } });
      }
      if (change.add.length > 0) {
        // Only the user's own live products can go in; ids of anyone else's are silently skipped.
        const live = await tx.product.findMany({
          where: { id: { in: [...change.add] }, userId, deletedAt: null },
          select: { id: true },
        });
        if (live.length > 0) {
          await tx.productListItem.createMany({ data: live.map((p) => ({ listId, productId: p.id })), skipDuplicates: true });
        }
      }
      const row = await tx.productList.update({ where: { id: listId }, data: { updatedAt: new Date() }, select: LIST_SELECT });
      return toRecord(row);
    });
  }
}
