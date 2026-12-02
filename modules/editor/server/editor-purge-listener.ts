import type { DbClient } from '@ellie/db';
import type { MediaPurgeListener } from '@ellie/mod-media/contracts';

/** Drops the text documents of images that were deleted from the media library. */
export class EditorPurgeListener implements MediaPurgeListener {
  constructor(private readonly db: DbClient) {}

  async onAssetsPurged(userId: string, assetIds: readonly string[]): Promise<void> {
    await this.db.mediaEdit.deleteMany({ where: { userId, assetId: { in: [...assetIds] } } });
  }
}
