import type { DbClient } from '@ellie/db';
import { ProductAudience } from '@ellie/mod-prompt-engine/contracts';
import { spokenProduct, type ProductCatalog, type ProductReader } from '../contracts';
import { readBrandStyle } from '../domain/brand-style';
import { usableOffer } from '../domain/offer';
import { currentLook } from '../domain/look';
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
          // Images and prompts use the short spoken name (long shop titles read badly on an image).
          ...spokenProduct(product),
          priceCents: product.priceCents,
          images: product.images.map((i) => ({ id: i.id, storageKey: i.storageKey, contentType: i.contentType })),
          brandStyle: readBrandStyle(product.brandStyle),
          // A shop import can change the price after the offer was saved: one that no longer fits is left out.
          offer: usableOffer(product.offer, product.priceCents),
          audience: readAudience(product.audience),
          look: currentLook(product),
        };
      },
    },
    catalog: {
      async listForDaily(userId) {
        return (await repo.listCatalog(userId)).map(({ shortName, shortBrand, ...row }) => {
          const spoken = spokenProduct({ ...row, shortName, shortBrand });
          return { ...row, spokenName: spoken.name, spokenBrand: spoken.brand, description: spoken.description };
        });
      },
    },
  };
}

/** Worker composition: the ports straight from the database. */
export function createPrismaProductPorts(db: DbClient) {
  return createProductPorts(new PrismaProductRepository(db));
}

function readAudience(value: string | null): ProductAudience | null {
  const audience = ProductAudience.safeParse(value);
  return audience.success ? audience.data : null;
}
