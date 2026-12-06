import type { DbClient, TxClient } from '@ellie/db';
import type { MediaAssetReader, StoredMediaAsset } from '@ellie/mod-media/contracts';
import type { CachedUrlSigner } from '@ellie/storage';
import type { GenerationItemDto, GenerationJobDto, ItemStatus, JobStatus } from '../contracts';
import { deriveJobStatus } from '../domain/lifecycle';

const ITEM_SELECT = {
  id: true,
  index: true,
  productId: true,
  status: true,
  errorCode: true,
  errorMessage: true,
  mediaAssetId: true,
} as const;

type ItemRow = {
  id: string;
  index: number;
  productId: string | null;
  status: string;
  errorCode: string | null;
  errorMessage: string | null;
  mediaAssetId: string | null;
};

/**
 * Builds API views of jobs and items. Shared by the API (GET, SSE snapshot) and the worker
 * (progress events), so both always describe state the same way. One query per job + one
 * asset query + one batched URL signing — never per item.
 */
export class JobViews {
  constructor(
    private readonly db: DbClient,
    private readonly assets: MediaAssetReader,
    private readonly urls: CachedUrlSigner,
  ) {}

  async job(userId: string, jobId: string): Promise<GenerationJobDto | null> {
    const [job] = await this.jobs(userId, { id: jobId }, 1);
    return job ?? null;
  }

  /** Newest jobs first, with their items — one jobs query, one asset query, one signing batch. */
  async recentJobs(userId: string, limit = 10): Promise<GenerationJobDto[]> {
    return this.jobs(userId, { purpose: 'content' }, limit);
  }

  /** These jobs (owner-scoped), newest first; unknown ids are left out. */
  async jobsByIds(userId: string, jobIds: readonly string[]): Promise<GenerationJobDto[]> {
    if (jobIds.length === 0) return [];
    return this.jobs(userId, { id: { in: [...jobIds] } }, jobIds.length);
  }

  private async jobs(userId: string, where: { id?: string | { in: string[] }; purpose?: 'content' | 'avatar' }, take: number): Promise<GenerationJobDto[]> {
    const jobs = await this.db.generationJob.findMany({
      where: { userId, ...where },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take,
      select: {
        id: true,
        type: true,
        status: true,
        templateId: true,
        modelKey: true,
        productId: true,
        aspectRatio: true,
        creditCost: true,
        createdAt: true,
        items: { select: ITEM_SELECT, orderBy: { index: 'asc' } },
      },
    });
    const items = await this.items(userId, jobs.flatMap((j) => j.items));
    const byId = new Map(items.map((i) => [i.id, i]));
    return jobs.map((job) => ({
      id: job.id,
      type: job.type as GenerationJobDto['type'],
      status: job.status as JobStatus,
      templateId: job.templateId,
      modelKey: job.modelKey,
      productId: job.productId,
      aspectRatio: job.aspectRatio,
      creditCost: job.creditCost,
      createdAt: job.createdAt.toISOString(),
      items: job.items.map((i) => byId.get(i.id)!),
    }));
  }

  async item(userId: string, itemId: string): Promise<GenerationItemDto | null> {
    const row = await this.db.generationItem.findFirst({ where: { id: itemId, userId }, select: ITEM_SELECT });
    return row ? (await this.items(userId, [row]))[0]! : null;
  }

  private async items(userId: string, rows: ItemRow[]): Promise<GenerationItemDto[]> {
    const assetIds = rows.flatMap((r) => (r.mediaAssetId ? [r.mediaAssetId] : []));
    const assets = new Map((await this.assets.findMany(userId, assetIds)).map((a) => [a.id, a]));
    const keys = [...assets.values()].flatMap((a) => [a.variants['512'], a.variants['1024'], a.storageKey]);
    const signed = await this.urls.urlsFor(keys);
    const urlOf = new Map(keys.map((key, i) => [key, signed[i]!]));

    return rows.map((row) => {
      const asset: StoredMediaAsset | undefined = row.mediaAssetId ? assets.get(row.mediaAssetId) : undefined;
      return {
        id: row.id,
        index: row.index,
        productId: row.productId,
        status: row.status as ItemStatus,
        error: row.errorCode ? { code: row.errorCode, message: row.errorMessage ?? '' } : null,
        image: asset
          ? {
              assetId: asset.id,
              width: asset.width,
              height: asset.height,
              thumbUrl: urlOf.get(asset.variants['512'])!,
              previewUrl: urlOf.get(asset.variants['1024'])!,
              url: urlOf.get(asset.storageKey)!,
            }
          : null,
      };
    });
  }
}

/** Recomputes and stores the job status from its items (one grouped query). */
export async function refreshJobStatus(tx: TxClient | DbClient, jobId: string): Promise<JobStatus> {
  const groups = await tx.generationItem.groupBy({ by: ['status'], where: { jobId }, _count: { _all: true } });
  const counts = Object.fromEntries(groups.map((g) => [g.status, g._count._all])) as Partial<Record<ItemStatus, number>>;
  const status = deriveJobStatus(counts);
  const terminal = ['completed', 'partially_failed', 'failed', 'cancelled'].includes(status);
  await tx.generationJob.update({
    where: { id: jobId },
    data: { status, ...(terminal ? { completedAt: new Date() } : {}) },
  });
  return status;
}
