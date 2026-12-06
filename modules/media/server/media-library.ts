import { NotFoundError, clampPageSize, decodeCursor, newId, toCursorPage } from '@ellie/core';
import type { DbClient } from '@ellie/db';
import { writeOutbox } from '@ellie/queue';
import type { CachedUrlSigner, StoragePort } from '@ellie/storage';
import {
  MEDIA_TOPIC,
  type CreateExportInput,
  type DeleteMediaResult,
  type MediaJob,
  type ListMediaQuery,
  type MediaAssetDetailDto,
  type MediaAssetDto,
  type MediaExportDto,
  type MediaPageDto,
  type MediaVariants,
} from '../contracts';

const LIST_SELECT = {
  id: true,
  width: true,
  height: true,
  createdAt: true,
  productId: true,
  templateId: true,
  modelKey: true,
  storageKey: true,
  variants: true,
  displayKey: true,
  displayVariants: true,
  editedAt: true,
} as const;

type Row = {
  id: string;
  width: number;
  height: number;
  createdAt: Date;
  productId: string | null;
  templateId: string | null;
  modelKey: string | null;
  storageKey: string;
  variants: unknown;
  displayKey: string | null;
  displayVariants: unknown;
  editedAt: Date | null;
};

const PERIOD_DAYS = { '7d': 7, '30d': 30 } as const;

/** Media library use cases: listing (cursor paged, filtered), detail, delete and zip exports. */
export class MediaLibrary {
  constructor(
    private readonly db: DbClient,
    private readonly storage: StoragePort,
    private readonly urls: CachedUrlSigner,
  ) {}

  async list(userId: string, query: ListMediaQuery): Promise<MediaPageDto> {
    const limit = clampPageSize(query.limit);
    const after = decodeCursor(query.cursor);
    const since = query.period !== 'all' ? new Date(Date.now() - PERIOD_DAYS[query.period] * 86_400_000) : null;
    const afterDate = after ? new Date(after.createdAt) : null;

    const rows = await this.db.mediaAsset.findMany({
      where: {
        userId,
        kind: 'content',
        deletedAt: null,
        ...(query.productId ? { productId: query.productId } : {}),
        ...(query.templateId ? { templateId: query.templateId } : {}),
        ...(since ? { createdAt: { gte: since } } : {}),
        ...(afterDate && after
          ? { OR: [{ createdAt: { lt: afterDate } }, { createdAt: afterDate, id: { lt: after.id } }] }
          : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      select: LIST_SELECT,
    });
    const page = toCursorPage(rows, limit);
    return { items: await this.toDtos(page.items), nextCursor: page.nextCursor };
  }

  async get(userId: string, assetId: string): Promise<MediaAssetDetailDto> {
    const row = await this.db.mediaAsset.findFirst({ where: { id: assetId, userId, deletedAt: null }, select: LIST_SELECT });
    if (!row) throw new NotFoundError('Image', assetId);
    const [dto] = await this.toDtos([row]);
    const name = `ellie-${row.createdAt.toISOString().slice(0, 10)}-${row.id.slice(-6)}`;
    const ext = (key: string) => key.split('.').pop() ?? 'png';
    const current = row.displayKey ?? row.storageKey;
    // Download links carry a filename, so they're signed per request (not cached).
    const [download, original] = await Promise.all([
      this.storage.createDownloadUrl(current, { downloadFilename: `${name}${row.displayKey ? '-edited' : ''}.${ext(current)}` }),
      this.storage.createDownloadUrl(row.storageKey, { downloadFilename: `${name}.${ext(row.storageKey)}` }),
    ]);
    return { ...dto!, downloadUrl: download.url, originalDownloadUrl: original.url };
  }

  /**
   * Deletes images: hidden at once (deletedAt) and, in the same transaction, a job for the worker
   * that removes the stored files and the rows. Already deleted images count as done.
   */
  async remove(userId: string, assetIds: readonly string[]): Promise<DeleteMediaResult> {
    const ids = [...new Set(assetIds)];
    return this.db.$transaction(async (tx) => {
      const owned = await tx.mediaAsset.findMany({
        where: { id: { in: ids }, userId, kind: 'content' },
        select: { id: true, deletedAt: true },
      });
      if (owned.length !== ids.length) throw new NotFoundError('Image');
      const pending = owned.filter((a) => !a.deletedAt).map((a) => a.id);
      if (pending.length === 0) return { deleted: 0 };
      await tx.mediaAsset.updateMany({ where: { id: { in: pending }, deletedAt: null }, data: { deletedAt: new Date() } });
      const job: MediaJob = { type: 'purge', userId, assetIds: pending };
      await writeOutbox(tx, [{ topic: MEDIA_TOPIC, dedupeKey: `purge-${newId()}`, payload: job }]);
      return { deleted: pending.length };
    });
  }

  /** Retention (MediaRetention): every live image of these jobs, any kind but avatar portraits. */
  async removeForJobs(userId: string, jobIds: readonly string[]): Promise<DeleteMediaResult> {
    if (jobIds.length === 0) return { deleted: 0 };
    return this.db.$transaction(async (tx) => {
      const live = await tx.mediaAsset.findMany({
        where: { userId, generationJobId: { in: [...jobIds] }, kind: { not: 'avatar' }, deletedAt: null },
        select: { id: true },
      });
      const ids = live.map((a) => a.id);
      if (ids.length === 0) return { deleted: 0 };
      await tx.mediaAsset.updateMany({ where: { id: { in: ids }, deletedAt: null }, data: { deletedAt: new Date() } });
      const job: MediaJob = { type: 'purge', userId, assetIds: ids };
      await writeOutbox(tx, [{ topic: MEDIA_TOPIC, dedupeKey: `purge-${newId()}`, payload: job }]);
      return { deleted: ids.length };
    });
  }

  async createExport(userId: string, input: CreateExportInput): Promise<MediaExportDto> {
    const id = newId();
    const owned = await this.db.mediaAsset.count({ where: { userId, deletedAt: null, id: { in: input.assetIds } } });
    if (owned !== new Set(input.assetIds).size) throw new NotFoundError('Image');
    await this.db.$transaction(async (tx) => {
      await tx.mediaExport.create({ data: { id, userId, status: 'queued', assetIds: [...new Set(input.assetIds)] } });
      await writeOutbox(tx, [{ topic: MEDIA_TOPIC, dedupeKey: id, payload: { type: 'export', exportId: id } satisfies MediaJob }]);
    });
    return this.getExport(userId, id);
  }

  async getExport(userId: string, exportId: string): Promise<MediaExportDto> {
    const row = await this.db.mediaExport.findFirst({ where: { id: exportId, userId } });
    if (!row) throw new NotFoundError('Export', exportId);
    const downloadUrl =
      row.status === 'ready' && row.storageKey
        ? (await this.storage.createDownloadUrl(row.storageKey, { downloadFilename: `ellie-images-${row.id.slice(-6)}.zip` })).url
        : null;
    return {
      id: row.id,
      status: row.status as MediaExportDto['status'],
      imageCount: row.assetIds.length,
      downloadUrl,
      error: row.error,
    };
  }

  /** One batched signing call for every visible thumbnail/preview. */
  private async toDtos(rows: Row[]): Promise<MediaAssetDto[]> {
    const shown = rows.map((r) => (r.displayVariants ?? r.variants) as MediaVariants);
    const keys = shown.flatMap((v) => [v['512'], v['1024']]);
    const signed = await this.urls.urlsFor(keys);
    return rows.map((row, i) => ({
      id: row.id,
      width: row.width,
      height: row.height,
      createdAt: row.createdAt.toISOString(),
      productId: row.productId,
      templateId: row.templateId,
      modelKey: row.modelKey,
      edited: Boolean(row.displayKey),
      thumbUrl: signed[i * 2]!,
      previewUrl: signed[i * 2 + 1]!,
    }));
  }
}
