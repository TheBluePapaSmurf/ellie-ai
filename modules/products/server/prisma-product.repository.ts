import type { CursorPosition } from '@ellie/core';
import { Prisma, type DbClient } from '@ellie/db';
import type {
  NewProductRecord,
  ProductCatalogEntry,
  ProductFieldChanges,
  ProductImageChanges,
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

  async listByUser(
    userId: string,
    { limit, after, search }: { limit: number; after: CursorPosition | null; search?: string },
  ): Promise<ProductSummaryRecord[]> {
    const afterDate = after ? new Date(after.createdAt) : null;
    const term = search?.trim();
    const contains = term ? { contains: term, mode: 'insensitive' as const } : null;
    // One query: cover thumbnail + image count are loaded with the page, never per row.
    const rows = await this.db.product.findMany({
      where: {
        userId,
        deletedAt: null,
        AND: [
          afterDate && after
            ? { OR: [{ createdAt: { lt: afterDate } }, { createdAt: afterDate, id: { lt: after.id } }] }
            : {},
          contains
            ? {
                OR: [
                  { name: contains },
                  { shortName: contains },
                  { brand: contains },
                  { shortBrand: contains },
                  { tiktokProductId: contains },
                ],
              }
            : {},
        ],
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      select: {
        id: true,
        name: true,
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

  async softDelete(userId: string, productId: string): Promise<boolean> {
    const { count } = await this.db.product.updateMany({
      where: { id: productId, userId, deletedAt: null },
      data: { deletedAt: new Date() },
    });
    return count > 0;
  }

  async listCatalog(userId: string): Promise<ProductCatalogEntry[]> {
    return this.db.product.findMany({
      where: { userId, deletedAt: null, images: { some: {} } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, name: true, brand: true, shortName: true, shortBrand: true, description: true, favorite: true, priceCents: true, tiktokProductId: true },
    });
  }
}
