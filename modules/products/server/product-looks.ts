import type { TextModelRegistry } from '@ellie/ai-providers';
import type { DbClient } from '@ellie/db';
import type { ModelSource } from '@ellie/mod-models/contracts';
import { PRODUCT_LOOK_PHOTOS, type ProductLookWriter } from '@ellie/mod-prompt-engine/contracts';
import type { Logger } from '@ellie/observability';
import type { StoragePort } from '@ellie/storage';
import { spokenProduct, type ProductLooks } from '../contracts';
import { currentLook, lookSourceOf } from '../domain/look';
import { askTextModel } from './text-model-call';

/** Products per ensure() (the rest next time) and text-model calls at the same time. */
const MAX_PER_RUN = 200;
const PARALLEL = 5;

/**
 * Writes each product's look (a visual description from its photos) once, and again after its
 * photos changed. One text-model call per product with its stored 512 px thumbnails (cheap to
 * send, plenty to read a label). Best effort: a failure leaves the product without a look, so it
 * is generated with its photos as before and tried again next time.
 */
export class PrismaProductLooks implements ProductLooks {
  constructor(
    private readonly deps: {
      db: DbClient;
      storage: StoragePort;
      models: ModelSource;
      textModels: TextModelRegistry;
      writer: ProductLookWriter;
      logger: Logger;
    },
  ) {}

  async ensure(userId: string, productIds?: readonly string[]): Promise<void> {
    const { db, logger } = this.deps;
    try {
      const rows = await db.product.findMany({
        where: { userId, deletedAt: null, images: { some: {} }, ...(productIds ? { id: { in: [...productIds] } } : {}) },
        orderBy: { id: 'asc' },
        select: {
          id: true,
          name: true,
          brand: true,
          description: true,
          shortName: true,
          shortBrand: true,
          look: true,
          lookSource: true,
          images: { select: { id: true, thumbKey: true }, orderBy: { position: 'asc' }, take: PRODUCT_LOOK_PHOTOS },
        },
      });
      const todo = rows.filter((row) => currentLook(row) === null).slice(0, MAX_PER_RUN);
      for (let i = 0; i < todo.length; i += PARALLEL) await Promise.all(todo.slice(i, i + PARALLEL).map((row) => this.write(userId, row)));
    } catch (error) {
      logger.warn({ err: error, userId }, 'product looks not written');
    }
  }

  private async write(userId: string, row: {
    id: string;
    name: string;
    brand: string;
    description: string | null;
    shortName: string | null;
    shortBrand: string | null;
    images: { id: string; thumbKey: string }[];
  }): Promise<void> {
    const { db, storage, models, textModels, writer, logger } = this.deps;
    try {
      const photos = await Promise.all(row.images.map(async (image) => ({ mimeType: 'image/webp', data: await storage.getObject(image.thumbKey) })));
      const spoken = spokenProduct(row);
      const look = await askTextModel(models, textModels, {
        request: writer.request({ name: spoken.name, brand: spoken.brand, description: spoken.description, photoCount: photos.length }),
        images: photos,
        temperature: 0.2,
        meta: { userId, kind: 'product-look' },
        parse: (json) => writer.parse(json),
        notSetUp: 'No text model is set up.',
        unavailable: 'The product look couldn’t be written right now.',
      });
      // lookSource names the photos it was written from: if they changed meanwhile, the look reads as outdated.
      await db.product.update({ where: { id: row.id }, data: { look, lookSource: lookSourceOf(row.images) } });
    } catch (error) {
      logger.warn({ err: error, productId: row.id }, 'product look not written');
    }
  }
}
