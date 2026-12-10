import type { DbClient } from '@ellie/db';
import type { DailyVolumeRow, GenerationStats, ItemTokensRow, ModelUsageRow } from '../contracts';

/** Aggregations in SQL (one query each), never row-by-row in application code. */
export class PrismaGenerationStats implements GenerationStats {
  constructor(private readonly db: DbClient) {}

  async modelUsage(since: Date): Promise<ModelUsageRow[]> {
    return this.db.$queryRaw<ModelUsageRow[]>`
      SELECT model_key AS "modelKey", provider,
        COUNT(*)::int AS attempts,
        COUNT(*) FILTER (WHERE outcome = 'succeeded')::int AS succeeded,
        COUNT(*) FILTER (WHERE outcome = 'failed')::int AS failed,
        COUNT(*) FILTER (WHERE outcome = 'uncertain')::int AS uncertain,
        ROUND(AVG(duration_ms))::int AS "avgDurationMs",
        ROUND(PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY duration_ms))::int AS "p95DurationMs",
        COALESCE(SUM(input_tokens), 0)::int AS "inputTokens",
        COALESCE(SUM(output_tokens), 0)::int AS "outputTokens"
      FROM generation_attempts
      WHERE started_at >= ${since}
      GROUP BY model_key, provider
      ORDER BY attempts DESC`;
  }

  async dailyVolume(since: Date): Promise<DailyVolumeRow[]> {
    return this.db.$queryRaw<DailyVolumeRow[]>`
      SELECT to_char(date_trunc('day', finished_at), 'YYYY-MM-DD') AS day,
        COUNT(*) FILTER (WHERE status = 'succeeded')::int AS succeeded,
        COUNT(*) FILTER (WHERE status = 'failed')::int AS failed
      FROM generation_items
      WHERE finished_at >= ${since} AND status IN ('succeeded', 'failed')
      GROUP BY 1 ORDER BY 1`;
  }

  async durations(since: Date): Promise<{ avgMs: number | null; p95Ms: number | null }> {
    const [row] = await this.db.$queryRaw<{ avgMs: number | null; p95Ms: number | null }[]>`
      SELECT ROUND(AVG(duration_ms))::int AS "avgMs",
        ROUND(PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY duration_ms))::int AS "p95Ms"
      FROM generation_attempts WHERE started_at >= ${since} AND outcome = 'succeeded'`;
    return row ?? { avgMs: null, p95Ms: null };
  }

  async errorCodes(since: Date): Promise<{ code: string; count: number }[]> {
    return this.db.$queryRaw<{ code: string; count: number }[]>`
      SELECT error_code AS code, COUNT(*)::int AS count
      FROM generation_items
      WHERE status = 'failed' AND finished_at >= ${since} AND error_code IS NOT NULL
      GROUP BY error_code ORDER BY count DESC`;
  }

  async itemTokens(itemIds: readonly string[]): Promise<ItemTokensRow[]> {
    if (itemIds.length === 0) return [];
    // The newest succeeded attempt per item (an item succeeds once; a redelivered job never adds a second).
    return this.db.$queryRaw<ItemTokensRow[]>`
      SELECT DISTINCT ON (a.item_id) a.item_id::text AS "itemId", a.model_key AS "modelKey", i.delivery,
        a.input_tokens AS "inputTokens", a.output_tokens AS "outputTokens"
      FROM generation_attempts a JOIN generation_items i ON i.id = a.item_id
      WHERE a.item_id = ANY(${[...itemIds]}::uuid[]) AND a.outcome = 'succeeded'
      ORDER BY a.item_id, a.started_at DESC`;
  }
}
