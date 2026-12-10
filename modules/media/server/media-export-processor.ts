import { pipeline } from 'node:stream/promises';
import { ZipArchive } from 'archiver';
import type { DbClient } from '@ellie/db';
import { attributeWorkTo, type Logger } from '@ellie/observability';
import type { StoragePort } from '@ellie/storage';

/**
 * Builds a zip of the selected images and streams it straight into storage — files are added one
 * at a time, so memory stays flat no matter how many images are selected.
 */
export class MediaExportProcessor {
  constructor(
    private readonly db: DbClient,
    private readonly storage: StoragePort,
    private readonly logger: Logger,
  ) {}

  async process(exportId: string): Promise<void> {
    const claimed = await this.db.mediaExport.updateMany({ where: { id: exportId, status: 'queued' }, data: { status: 'running' } });
    if (claimed.count === 0) return;
    const job = await this.db.mediaExport.findUniqueOrThrow({ where: { id: exportId } });
    attributeWorkTo(job.userId);

    try {
      const assets = await this.db.mediaAsset.findMany({
        where: { id: { in: job.assetIds }, userId: job.userId, deletedAt: null },
        orderBy: { createdAt: 'asc' },
        select: { id: true, storageKey: true, displayKey: true, createdAt: true },
      });
      const key = `users/${job.userId}/exports/${exportId}.zip`;
      const archive = new ZipArchive({ zlib: { level: 0 } }); // images are already compressed
      const upload = pipeline(archive, this.storage.openWriteStream(key, { contentType: 'application/zip' }));

      for (const [i, asset] of assets.entries()) {
        const source = asset.displayKey ?? asset.storageKey;
        // An image deleted while the zip is being built is left out instead of failing the download.
        const data = await this.storage.getObject(source).catch(async (error: unknown) => {
          if (await this.storage.exists(source)) throw error;
          return null;
        });
        if (!data) continue;
        const ext = source.split('.').pop() ?? 'png';
        archive.append(data, { name: `ellie-${String(i + 1).padStart(3, '0')}-${asset.id.slice(-6)}.${ext}`, date: asset.createdAt });
      }
      await archive.finalize();
      await upload;

      await this.db.mediaExport.update({ where: { id: exportId }, data: { status: 'ready', storageKey: key, finishedAt: new Date() } });
      this.logger.info({ exportId, images: assets.length }, 'media export ready');
    } catch (error) {
      this.logger.error({ exportId, err: error }, 'media export failed');
      await this.db.mediaExport.update({
        where: { id: exportId },
        data: { status: 'failed', error: 'The download could not be prepared. Try again.', finishedAt: new Date() },
      });
    }
  }
}
