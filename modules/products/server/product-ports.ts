import type { DbClient } from '@ellie/db';
import type { ProductCatalog, ProductReader } from '../contracts';
import { readBrandStyle } from '../domain/brand-style';
import type { ProductRepository } from '../domain/ports';
import { PrismaProductRepository } from './prisma-product.repository';

/** The products module's ports for other modules, from one repository (API and worker alike). */
export function createProductPorts(repo: ProductRepository): { reader: ProductReader; catalog: ProductCatalog } {
  return {
    reader: {
      async getForGeneration(userId, productId) {
        const product = await repo.findOwned(userId, productId);
        if (!product) return null;
        return {
          id: product.id,
          name: product.name,
          brand: product.brand,
          description: product.description,
          priceCents: product.priceCents,
          images: product.images.map((i) => ({ id: i.id, storageKey: i.storageKey, contentType: i.contentType })),
          brandStyle: readBrandStyle(product.brandStyle),
        };
      },
    },
    catalog: { listForDaily: (userId) => repo.listCatalog(userId) },
  };
}

/** Worker composition: the ports straight from the database. */
export function createPrismaProductPorts(db: DbClient) {
  return createProductPorts(new PrismaProductRepository(db));
}
