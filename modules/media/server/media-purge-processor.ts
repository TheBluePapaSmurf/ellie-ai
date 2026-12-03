import type { DbClient } from '@ellie/db';
import type { Logger } from '@ellie/observability';
import type { CachedUrlSigner, StoragePort } from '@ellie/storage';
import type { MediaPurgeListener } from '../contracts';
import { assetStorageKeys } from '../domain/storage-keys';

/**
 * Removes the files of deleted assets, then the rows. Idempotent: a retry after a crash deletes
 * whatever is left (missing objects are ignored) and finishes the job.
 */
export class MediaPurgeProcessor {
  constructor(
    private readonly db: DbClient,
    private readonly storage: StoragePort,
    private readonly urls: CachedUrlSigner | null,
    private readonly listeners: readonly MediaPurgeListener[],
    private readonly logger: Logger,
  ) {}

  /**
   * Deletes stored objects another module owns (idempotent: missing objects are ignored) and the
   * given avatar portraits, which are marked deleted first and then purged like any asset.
   */
  async purgeObjects(userId: string, keys: readonly string[], avatarAssetIds: readonly string[] = []): Promise<void> {
    if (avatarAssetIds.length > 0) {
      await this.db.mediaAsset.updateMany({
        where: { id: { in: [...avatarAssetIds] }, userId, kind: 'avatar', deletedAt: null },
        data: { deletedAt: new Date() },
      });
      await this.process(userId, avatarAssetIds);
    }
    for (const key of keys) await this.storage.deleteObject(key);
    await this.urls?.forget([...keys]);
    this.logger.info({ userId, objects: keys.length, portraits: avatarAssetIds.length }, 'private files purged');
  }

  async process(userId: string, assetIds: readonly string[]): Promise<void> {
    const assets = await this.db.mediaAsset.findMany({
      where: { id: { in: [...assetIds] }, userId, deletedAt: { not: null } },
      select: { id: true, storageKey: true, variants: true, displayKey: true, displayVariants: true },
    });
    if (assets.length === 0) return;

    const keys = assets.flatMap(assetStorageKeys);
    for (const key of keys) await this.storage.deleteObject(key);
    await this.urls?.forget(keys);

    const ids = assets.map((a) => a.id);
    for (const listener of this.listeners) await listener.onAssetsPurged(userId, ids);
    await this.db.mediaAsset.deleteMany({ where: { id: { in: ids }, userId, deletedAt: { not: null } } });
    this.logger.info({ userId, assets: ids.length, objects: keys.length }, 'deleted media purged');
  }
}
