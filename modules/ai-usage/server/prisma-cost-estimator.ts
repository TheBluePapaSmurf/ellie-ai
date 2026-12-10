import type { DbClient } from '@ellie/db';
import { estimatedImageCostUsd, type ModelSource } from '@ellie/mod-models/contracts';
import {
  ESTIMATE_HEADROOM,
  ESTIMATE_MIN_SAMPLES,
  ESTIMATE_WINDOW_DAYS,
  type AiCostEstimator,
  type ImageCostEstimate,
  type ImageCostQuery,
} from '../contracts';
import { estimateImageUsd, type HistoryLevel } from '../domain/pricing';

const CACHE_MS = 5 * 60_000;

/**
 * Estimates an image from the last days' images priced from tokens (estimates never count), most
 * specific first: model + price list + format + quality + reference photos, then without the
 * reference count, then the model alone; else the model's typical call. Cached a few minutes per
 * query (an estimate needn't be fresher; holds for a big batch ask the same question many times).
 */
export class PrismaCostEstimator implements AiCostEstimator {
  private readonly cache = new Map<string, { at: number; value: ImageCostEstimate }>();

  constructor(
    private readonly db: DbClient,
    private readonly models: ModelSource,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async estimateImage(query: ImageCostQuery): Promise<ImageCostEstimate> {
    const key = JSON.stringify([
      query.modelKey,
      query.delivery,
      query.aspectRatio ?? null,
      query.quality ?? null,
      query.referenceCount ?? null,
    ]);
    const hit = this.cache.get(key);
    const at = this.now().getTime();
    if (hit && at - hit.at < CACHE_MS) return hit.value;

    const model = await this.models.get(query.modelKey).catch(() => null);
    const typical = model ? estimatedImageCostUsd(model, query.delivery) : null;
    // No token prices = the model's calls can't be priced: no estimate, whatever its history.
    if (typical === null) return this.remember(key, at, { usd: null, basis: 'none' });
    const since = new Date(at - ESTIMATE_WINDOW_DAYS * 86_400_000);
    const base = {
      modelKey: query.modelKey,
      kind: 'image',
      delivery: query.delivery,
      estimated: false,
      outcome: 'succeeded',
      createdAt: { gte: since },
    };
    const wheres = [
      ...(query.referenceCount !== undefined && query.aspectRatio !== undefined
        ? [
            {
              ...base,
              aspectRatio: query.aspectRatio,
              quality: query.quality ?? null,
              referenceCount: query.referenceCount,
            },
          ]
        : []),
      ...(query.aspectRatio !== undefined
        ? [{ ...base, aspectRatio: query.aspectRatio, quality: query.quality ?? null }]
        : []),
      base,
    ];
    const levels: HistoryLevel[] = await Promise.all(
      wheres.map(async (where) => {
        const r = await this.db.aiCall.aggregate({
          where,
          _avg: { costMicroUsd: true },
          _count: { _all: true },
        });
        return {
          averageUsd: r._avg.costMicroUsd === null ? null : r._avg.costMicroUsd / 1_000_000,
          samples: r._count._all,
        };
      }),
    );
    return this.remember(
      key,
      at,
      estimateImageUsd(levels, typical, ESTIMATE_HEADROOM, ESTIMATE_MIN_SAMPLES),
    );
  }

  private remember(key: string, at: number, value: ImageCostEstimate): ImageCostEstimate {
    this.cache.set(key, { at, value });
    return value;
  }
}
