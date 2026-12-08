import { Inject, Injectable } from '@nestjs/common';
import type { DbClient } from '@ellie/db';
import { MEDIA_ASSET_READER, type MediaAssetReader } from '@ellie/mod-media/contracts';
import { PRODUCT_CATALOG, type ProductCatalog } from '@ellie/mod-products/contracts';
import { DB, URL_SIGNER } from '@ellie/nest-kit';
import type { CachedUrlSigner } from '@ellie/storage';
import { dropInProgress, entryInProgress, type CompleteDailyDrop, type DailyPost, type DailyPosts } from '../contracts';
import { imagesFor } from '../domain/selection';
import { DailyService } from './daily.service';

const DEFAULT_TIMEZONE = 'Europe/Amsterdam';

/**
 * The current drop for the TikTok scheduler, only once it is completely made. Images are signed
 * fresh on every call and point at the version the user sees (with overlay text).
 */
@Injectable()
export class DailyPostsReader implements DailyPosts {
  constructor(
    @Inject(DB) private readonly db: DbClient,
    @Inject(PRODUCT_CATALOG) private readonly catalog: ProductCatalog,
    @Inject(MEDIA_ASSET_READER) private readonly assets: MediaAssetReader,
    @Inject(URL_SIGNER) private readonly urls: CachedUrlSigner,
    private readonly daily: DailyService,
  ) {}

  async completeDrop(userId: string, runId?: string, options: { partial?: boolean } = {}): Promise<CompleteDailyDrop | null> {
    const { run } = runId ? await this.daily.runById(userId, runId) : await this.daily.today(userId);
    if (!run || run.status !== 'generating') return null;
    if (!options.partial && dropInProgress(run)) return null;
    // Partial: what is finished now; posts still being made are added by a later claim.
    const entries = options.partial ? run.entries.filter((e) => !entryInProgress(e)) : run.entries;

    const [schedule, catalog, assets] = await Promise.all([
      this.db.dailySchedule.findUnique({ where: { userId }, select: { timezone: true } }),
      this.catalog.listForDaily(userId),
      this.assets.findMany(userId, entries.flatMap((e) => e.images.map((i) => i.assetId))),
    ]);
    const tiktokIds = new Map(catalog.map((p) => [p.id, p.tiktokProductId]));
    const assetById = new Map(assets.map((a) => [a.id, a]));
    const keys = assets.map((a) => a.displayKey ?? a.storageKey);
    const signed = await this.urls.urlsFor(keys);
    const urlOf = new Map(keys.map((key, i) => [key, signed[i]!]));

    const posts: DailyPost[] = [];
    const unusable: CompleteDailyDrop['unusable'] = [];
    for (const entry of entries) {
      const images = entry.images.flatMap((image) => {
        const asset = assetById.get(image.assetId);
        if (!asset) return [];
        const key = asset.displayKey ?? asset.storageKey;
        return [{ url: urlOf.get(key)!, contentType: contentTypeOf(key, asset.contentType), width: image.width, height: image.height }];
      });
      const reason =
        entry.status !== 'queued'
          ? entry.error ?? 'not made'
          : images.length < imagesFor(entry.templateId)
            ? entry.error ?? 'images missing'
            : !entry.caption
              ? 'no caption'
              : null;
      if (reason) {
        unusable.push({ entryId: entry.id, productName: entry.productName, reason });
        continue;
      }
      posts.push({
        entryId: entry.id,
        productId: entry.productId,
        productName: entry.productName,
        tiktokProductId: tiktokIds.get(entry.productId) ?? null,
        templateId: entry.templateId,
        caption: entry.caption!,
        hashtags: entry.hashtags,
        images,
      });
    }
    return { runId: run.id, runDate: run.runDate, timezone: schedule?.timezone ?? DEFAULT_TIMEZONE, expiresAt: new Date(run.expiresAt), posts, unusable, inProgress: run.entries.length - entries.length };
  }
}

/** A display version is a re-rendered file; its extension tells its type. */
function contentTypeOf(key: string, fallback: string): string {
  const ext = key.split('.').pop()?.toLowerCase();
  if (ext === 'png') return 'image/png';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  return fallback;
}
