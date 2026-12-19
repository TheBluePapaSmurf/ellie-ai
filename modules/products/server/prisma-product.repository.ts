import { Prisma, type DbClient } from '@ellie/db';
import type {
  NewProductRecord,
  ProductCatalogEntry,
  ProductFieldChanges,
  ProductImageChanges,
  ProductListFilter,
  ProductRecord,
  ProductRepository,
  ProductSummaryRecord,
} from '../domain/ports';

const IMAGE_SELECT = {
  id: true,
  position: true,
  storageKey: true,
  thumbKey: true,
  contentType: true,
  width: true,
  height: true,
  sizeBytes: true,
} as const;

const PRODUCT_SELECT = {
  id: true,
  userId: true,
  name: true,
  brand: true,
  description: true,
  priceCents: true,
  brandStyle: true,
  offer: true,
  favorite: true,
  tiktokProductId: true,
  shortName: true,
  shortBrand: true,
  audience: true,
  look: true,
  lookSource: true,
  shopSnapshot: true,
  importedAt: true,
  createdAt: true,
  updatedAt: true,
  images: { select: IMAGE_SELECT, orderBy: { position: 'asc' } },
} as const;

export class PrismaProductRepository implements ProductRepository {
  constructor(private readonly db: DbClient) {}

  async listByUser(userId: string, filter: ProductListFilter): Promise<ProductSummaryRecord[]> {
    const { limit, sort, after, terms } = filter;
    const conditions: Prisma.ProductWhereInput[] = terms.map((term) => {
      const contains = { contains: term, mode: 'insensitive' as const };
      return {
        OR: [{ name: contains }, { shortName: contains }, { brand: contains }, { shortBrand: contains }, { tiktokProductId: contains }],
      };
    });
    if (after?.s === 'newest') {
      const at = new Date(after.createdAt);
      conditions.push({ OR: [{ createdAt: { lt: at } }, { createdAt: at, id: { lt: after.id } }] });
    }
    if (after?.s === 'name') conditions.push({ OR: [{ nameKey: { gt: after.name } }, { nameKey: after.name, id: { gt: after.id } }] });
    if (filter.favorite) conditions.push({ favorite: true });
    if (filter.brand) conditions.push({ brand: filter.brand });
    if (filter.listId) conditions.push({ listItems: { some: { listId: filter.listId } } });

    // One query: cover thumbnail + image count are loaded with the page, never per row.
    const rows = await this.db.product.findMany({
      where: { userId, deletedAt: null, AND: conditions },
      orderBy: sort === 'name' ? [{ nameKey: 'asc' }, { id: 'asc' }] : [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      select: {
        id: true,
        name: true,
        nameKey: true,
        brand: true,
        priceCents: true,
        brandStyle: true,
        favorite: true,
        importedAt: true,
        createdAt: true,
        updatedAt: true,
        _count: { select: { images: true } },
        images: { select: { thumbKey: true }, orderBy: { position: 'asc' }, take: 1 },
      },
    });
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      sortName: row.nameKey ?? row.name.toLowerCase(),
      brand: row.brand,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      imageCount: row._count.images,
      coverThumbKey: row.images[0]?.thumbKey ?? null,
      priceCents: row.priceCents,
      brandStyle: row.brandStyle,
      favorite: row.favorite,
      importedAt: row.importedAt,
    }));
  }

  async listBrands(userId: string): Promise<{ brand: string; count: number }[]> {
    const groups = await this.db.product.groupBy({
      by: ['brand'],
      where: { userId, deletedAt: null },
      _count: { _all: true },
      orderBy: { brand: 'asc' },
    });
    return groups.map((g) => ({ brand: g.brand, count: g._count._all }));
  }

  async findOwned(userId: string, productId: string): Promise<ProductRecord | null> {
    return this.db.product.findFirst({
      where: { id: productId, userId, deletedAt: null },
      select: PRODUCT_SELECT,
    });
  }

  async findByShopProduct(userId: string, tiktokProductId: string): Promise<ProductRecord | null> {
    return this.db.product.findFirst({
      where: { userId, tiktokProductId, deletedAt: null },
      select: PRODUCT_SELECT,
    });
  }

  async create(product: NewProductRecord): Promise<ProductRecord> {
    return this.db.product.create({
      data: {
        id: product.id,
        userId: product.userId,
        name: product.name,
        brand: product.brand,
        description: product.description,
        priceCents: product.priceCents,
        tiktokProductId: product.tiktokProductId ?? null,
        ...(product.shopSnapshot ? { shopSnapshot: product.shopSnapshot as Prisma.InputJsonValue } : {}),
        importedAt: product.importedAt ?? null,
        ...(product.brandStyle ? { brandStyle: product.brandStyle as Prisma.InputJsonValue } : {}),
        ...(product.offer ? { offer: product.offer as Prisma.InputJsonValue } : {}),
        images: { create: product.images },
      },
      select: PRODUCT_SELECT,
    });
  }

  async update(
    productId: string,
    fields: ProductFieldChanges,
    images?: ProductImageChanges,
  ): Promise<ProductRecord> {
    // All-or-nothing: field changes, reordering, additions and removals commit together.
    return this.db.$transaction(async (tx) => {
      if (images) {
        if (images.remove.length > 0) {
          await tx.productImage.deleteMany({ where: { productId, id: { in: images.remove } } });
        }
        for (const { id, position } of images.keep) {
          await tx.productImage.update({ where: { id, productId }, data: { position } });
        }
        if (images.add.length > 0) {
          await tx.productImage.createMany({ data: images.add.map((image) => ({ ...image, productId })) });
        }
      }
      // A new name or brand needs a new short name (ProductNames fills it again).
      const renamed =
        fields.name !== undefined || fields.brand !== undefined
          ? await tx.product.findUnique({ where: { id: productId }, select: { name: true, brand: true } })
          : null;
      const resetShort = renamed !== null && ((fields.name !== undefined && fields.name !== renamed.name) || (fields.brand !== undefined && fields.brand !== renamed.brand));
      return tx.product.update({
        where: { id: productId },
        // Touch updatedAt even when only images changed. JSON null must be Prisma.DbNull.
        data: {
          name: fields.name,
          brand: fields.brand,
          description: fields.description,
          priceCents: fields.priceCents,
          favorite: fields.favorite,
          tiktokProductId: fields.tiktokProductId,
          importedAt: fields.importedAt,
          ...(resetShort ? { shortName: null, shortBrand: null, audience: null } : {}),
          ...(fields.shopSnapshot === undefined ? {} : { shopSnapshot: fields.shopSnapshot as Prisma.InputJsonValue }),
          ...(fields.brandStyle === undefined
            ? {}
            : { brandStyle: fields.brandStyle === null ? Prisma.DbNull : (fields.brandStyle as Prisma.InputJsonValue) }),
          ...(fields.offer === undefined ? {} : { offer: fields.offer === null ? Prisma.DbNull : (fields.offer as Prisma.InputJsonValue) }),
          updatedAt: new Date(),
        },
        select: PRODUCT_SELECT,
      });
    });
  }

  async softDeleteMany(userId: string, productIds: readonly string[]): Promise<number> {
    if (productIds.length === 0) return 0;
    return this.db.$transaction(async (tx) => {
      const live = await tx.product.findMany({
        where: { id: { in: [...productIds] }, userId, deletedAt: null },
        select: { id: true },
      });
      const ids = live.map((p) => p.id);
      if (ids.length === 0) return 0;
      // A deleted product leaves every list at once; generations keep referencing the row.
      await tx.productListItem.deleteMany({ where: { productId: { in: ids } } });
      const { count } = await tx.product.updateMany({
        where: { id: { in: ids }, deletedAt: null },
        data: { deletedAt: new Date() },
      });
      return count;
    });
  }

  async setFavoriteMany(userId: string, productIds: readonly string[], favorite: boolean): Promise<number> {
    if (productIds.length === 0) return 0;
    const { count } = await this.db.product.updateMany({
      where: { id: { in: [...productIds] }, userId, deletedAt: null },
      data: { favorite, updatedAt: new Date() },
    });
    return count;
  }

  async listCatalog(userId: string): Promise<ProductCatalogEntry[]> {
    return this.db.product.findMany({
      where: { userId, deletedAt: null, images: { some: {} } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, name: true, brand: true, shortName: true, shortBrand: true, description: true, favorite: true, priceCents: true, tiktokProductId: true },
    });
  }
}
