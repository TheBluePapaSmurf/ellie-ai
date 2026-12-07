import type { DbClient } from '@ellie/db';
import type { MediaAssetReader, StoredMediaAsset } from '../contracts';

/** One query for any number of assets (no per-item lookups). */
export class PrismaMediaAssetReader implements MediaAssetReader {
  constructor(private readonly db: DbClient) {}

  async findMany(userId: string, ids: readonly string[]): Promise<StoredMediaAsset[]> {
    if (ids.length === 0) return [];
    const rows = await this.db.mediaAsset.findMany({
      where: { userId, id: { in: [...ids] }, deletedAt: null },
      select: { id: true, storageKey: true, displayKey: true, contentType: true, variants: true, width: true, height: true },
    });
    return rows as StoredMediaAsset[];
  }
}
