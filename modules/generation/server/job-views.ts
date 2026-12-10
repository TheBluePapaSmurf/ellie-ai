import type { DbClient, TxClient } from '@ellie/db';
import type { UsageChargeReader } from '@ellie/mod-custom-plans/contracts';
import type { MediaAssetReader, StoredMediaAsset } from '@ellie/mod-media/contracts';
import type { CachedUrlSigner } from '@ellie/storage';
import type { Delivery, GeneratedImageDto, GenerationItemDto, GenerationJobDto, GenerationVersionDto, ItemStatus, JobStatus, RevisionMode } from '../contracts';
import { deriveJobStatusWithRevisions, revisionsLeft } from '../domain/revisions';

const ITEM_SELECT = {
  id: true,
  index: true,
  productId: true,
  status: true,
  errorCode: true,
  errorMessage: true,
  mediaAssetId: true,
  revisionRootId: true,
  revisionMode: true,
  revisionNote: true,
  creditTenths: true,
} as const;

type ItemRow = {
  id: string;
  index: number;
  productId: string | null;
  status: string;
  errorCode: string | null;
  errorMessage: string | null;
  mediaAssetId: string | null;
  revisionRootId: string | null;
  revisionMode: string | null;
  revisionNote: string | null;
  /** Tenths of a credit: the hold, or what was really spent once succeeded. */
  creditTenths: number;
};

/** What the job really cost so far: credits of the finished images, euros billed on a custom plan. */
function spentOf(items: readonly ItemRow[], billed: ReadonlyMap<string, number>): GenerationJobDto['spent'] {
  // An image billed in euros (custom plan) spent no credits.
  const credits = items.filter((i) => i.status === 'succeeded' && !billed.has(i.id)).reduce((sum, i) => sum + i.creditTenths, 0) / 10;
  const micros = items.reduce((sum, i) => sum + (billed.get(i.id) ?? 0), 0);
  return { credits, eur: billed.size || micros ? micros / 1_000_000 : null };
}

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
    /** Custom plans: what each finished image was billed (the job's real cost in euros). */
    private readonly charges?: Pick<UsageChargeReader, 'capturedFor'>,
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
        delivery: true,
        settings: true,
        templateId: true,
        modelKey: true,
        productId: true,
        aspectRatio: true,
        creditTenths: true,
        createdAt: true,
        items: { select: ITEM_SELECT, orderBy: { index: 'asc' } },
      },
    });
    const postJobs = jobs.filter((j) => j.type === 'post').map((j) => j.id);
    const allItemIds = jobs.flatMap((j) => j.items.map((i) => i.id));
    const [items, posts, billed] = await Promise.all([
      this.items(userId, jobs.flatMap((j) => j.items)),
      postJobs.length
        ? this.db.post.findMany({ where: { jobId: { in: postJobs } }, select: { jobId: true, templateId: true, slideCount: true, hook: true, caption: true, hashtags: true } })
        : Promise.resolve([]),
      this.charges && allItemIds.length ? this.charges.capturedFor(userId, allItemIds) : Promise.resolve(new Map<string, number>()),
    ]);
    const byId = new Map(items.map((i) => [i.id, i]));
    const postOf = new Map(posts.map(({ jobId, ...post }) => [jobId, post]));
    return jobs.map((job) => ({
      id: job.id,
      type: job.type as GenerationJobDto['type'],
      status: job.status as JobStatus,
      delivery: job.delivery as Delivery,
      needsSelfConsent: (job.settings as { selfConsent?: boolean } | null)?.selfConsent === true,
      templateId: job.templateId,
      modelKey: job.modelKey,
      productId: job.productId,
      aspectRatio: job.aspectRatio,
      creditCost: job.creditTenths / 10,
      spent: spentOf(job.items, billed),
      createdAt: job.createdAt.toISOString(),
      // Revisions are shown inside their original item, not as items of their own.
      items: job.items.filter((i) => !i.revisionRootId).map((i) => byId.get(i.id)!),
      ...(postOf.has(job.id) ? { post: postOf.get(job.id)! as GenerationJobDto['post'] } : {}),
    }));
  }

  /** The ORIGINAL item's view (with all its versions), also when `itemId` is one of its revisions. */
  async item(userId: string, itemId: string): Promise<GenerationItemDto | null> {
    const row = await this.db.generationItem.findFirst({ where: { id: itemId, userId }, select: { id: true, revisionRootId: true } });
    if (!row) return null;
    const rootId = row.revisionRootId ?? row.id;
    const rows = await this.db.generationItem.findMany({
      where: { userId, OR: [{ id: rootId }, { revisionRootId: rootId }] },
      select: ITEM_SELECT,
      orderBy: { index: 'asc' },
    });
    return (await this.items(userId, rows)).find((i) => i.id === rootId) ?? null;
  }

  /** Views of the original items in `rows`; revisions in `rows` become their versions. */
  private async items(userId: string, rows: ItemRow[]): Promise<GenerationItemDto[]> {
    const assetIds = rows.flatMap((r) => (r.mediaAssetId ? [r.mediaAssetId] : []));
    const assets = new Map((await this.assets.findMany(userId, assetIds)).map((a) => [a.id, a]));
    const keys = [...assets.values()].flatMap((a) => [a.variants['512'], a.variants['1024'], a.storageKey]);
    const signed = await this.urls.urlsFor(keys);
    const urlOf = new Map(keys.map((key, i) => [key, signed[i]!]));

    const imageOf = (row: ItemRow): GeneratedImageDto | null => {
      const asset: StoredMediaAsset | undefined = row.mediaAssetId ? assets.get(row.mediaAssetId) : undefined;
      return asset
        ? {
            assetId: asset.id,
            width: asset.width,
            height: asset.height,
            thumbUrl: urlOf.get(asset.variants['512'])!,
            previewUrl: urlOf.get(asset.variants['1024'])!,
            url: urlOf.get(asset.storageKey)!,
          }
        : null;
    };
    const errorOf = (row: ItemRow) => (row.errorCode ? { code: row.errorCode, message: row.errorMessage ?? '' } : null);

    const versionsOf = new Map<string, GenerationVersionDto[]>();
    for (const row of [...rows].sort((a, b) => a.index - b.index)) {
      if (!row.revisionRootId) continue;
      const list = versionsOf.get(row.revisionRootId) ?? [];
      list.push({
        id: row.id,
        mode: (row.revisionMode ?? 'regenerate') as RevisionMode,
        note: row.revisionNote,
        status: row.status as ItemStatus,
        error: errorOf(row),
        image: imageOf(row),
      });
      versionsOf.set(row.revisionRootId, list);
    }

    return rows
      .filter((row) => !row.revisionRootId)
      .map((row) => {
        const versions = versionsOf.get(row.id) ?? [];
        return {
          id: row.id,
          index: row.index,
          productId: row.productId,
          status: row.status as ItemStatus,
          error: errorOf(row),
          image: imageOf(row),
          versions,
          revisionsLeft: revisionsLeft(versions.map((v) => v.status)),
        };
      });
  }
}

/** Recomputes and stores the job status from its items (one grouped query). */
export async function refreshJobStatus(tx: TxClient | DbClient, jobId: string): Promise<JobStatus> {
  const groups = await tx.generationItem.groupBy({ by: ['status', 'revisionMode'], where: { jobId }, _count: { _all: true } });
  const originals: Partial<Record<ItemStatus, number>> = {};
  const revisions: Partial<Record<ItemStatus, number>> = {};
  for (const g of groups) {
    const counts = g.revisionMode ? revisions : originals;
    counts[g.status as ItemStatus] = (counts[g.status as ItemStatus] ?? 0) + g._count._all;
  }
  const status = deriveJobStatusWithRevisions(originals, revisions);
  const terminal = ['completed', 'partially_failed', 'failed', 'cancelled'].includes(status);
  await tx.generationJob.update({
    where: { id: jobId },
    data: { status, ...(terminal ? { completedAt: new Date() } : {}) },
  });
  return status;
}
