import type { TextModelRegistry } from '@ellie/ai-providers';
import type { DbClient } from '@ellie/db';
import type { ModelSource } from '@ellie/mod-models/contracts';
import { SHORT_NAME_MAX, type ProductNamer } from '@ellie/mod-prompt-engine/contracts';
import type { Logger } from '@ellie/observability';
import type { ProductNames } from '../contracts';
import { askTextModel } from './text-model-call';

/** Titles per text-model call, and at most this many products per ensure() (the rest next time). */
const BATCH = 25;
const MAX_PER_RUN = 500;

/**
 * Gives products a short spoken name (and the real brand) for images and copy, and their audience
 * (women | men | all: who wears or uses it). Short names stay as they are; shop titles (long,
 * keyword-stuffed, often cut off) are shortened by the text model, which also answers the audience,
 * in batches. Best effort: a failed batch leaves its products as they were, so they're tried next time.
 */
export class PrismaProductNames implements ProductNames {
  constructor(
    private readonly deps: { db: DbClient; models: ModelSource; textModels: TextModelRegistry; namer: ProductNamer; logger: Logger },
  ) {}

  async ensure(userId: string, productIds?: readonly string[]): Promise<void> {
    const { db, logger } = this.deps;
    try {
      const rows = await db.product.findMany({
        where: { userId, deletedAt: null, OR: [{ shortName: null }, { audience: null }], ...(productIds ? { id: { in: [...productIds] } } : {}) },
        orderBy: { id: 'asc' },
        take: MAX_PER_RUN,
        select: { id: true, name: true, brand: true, tiktokProductId: true, shortName: true },
      });
      // A short name the seller typed is already how they say it.
      const plain = rows.filter((r) => r.shortName === null && !needsNaming(r));
      if (plain.length > 0) {
        await db.$transaction(plain.map((r) => db.product.update({ where: { id: r.id }, data: { shortName: r.name } })));
      }
      // Every row still asks the model: for its short name (shop titles) and/or its audience.
      for (let i = 0; i < rows.length; i += BATCH) await this.nameBatch(userId, rows.slice(i, i + BATCH));
    } catch (error) {
      logger.warn({ err: error, userId }, 'product short names not made');
    }
  }

  private async nameBatch(userId: string, rows: { id: string; name: string; brand: string; tiktokProductId: string | null; shortName: string | null }[]): Promise<void> {
    const { db, models, textModels, namer, logger } = this.deps;
    const refs = rows.map((r) => r.id);
    const byId = new Map(rows.map((r) => [r.id, r]));
    try {
      const names = await askTextModel(models, textModels, {
        request: namer.request({ products: rows.map((r) => ({ ref: r.id, title: r.name, brand: r.brand })) }),
        temperature: 0.2,
        meta: { userId, kind: 'product-name' },
        parse: (json) => namer.parse(json, refs),
        notSetUp: 'No text model is set up.',
        unavailable: 'Product names couldn’t be shortened right now.',
      });
      if (names.size === 0) return;
      await db.$transaction(
        [...names].map(([id, naming]) => {
          const row = byId.get(id)!;
          // Only unnamed shop titles take the model's name; named and hand-typed ones keep theirs.
          const rename = row.shortName === null && needsNaming(row);
          return db.product.update({
            where: { id },
            data: { audience: naming.audience, ...(rename ? { shortName: naming.name, shortBrand: naming.brand } : {}) },
          });
        }),
      );
    } catch (error) {
      logger.warn({ err: error, products: rows.length }, 'product short names batch failed');
    }
  }
}

/** Shop titles (or any long name) need a short name; a short hand-typed name doesn't. */
function needsNaming(row: { name: string; tiktokProductId: string | null }): boolean {
  return row.tiktokProductId !== null || row.name.length > SHORT_NAME_MAX;
}
