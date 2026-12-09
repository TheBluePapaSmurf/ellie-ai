import type { DbClient } from '@ellie/db';
import type { AiCostStats, ItemCallUsage, UserDayCost } from '../contracts';

export class PrismaAiCostStats implements AiCostStats {
  constructor(private readonly db: DbClient) {}

  async costByModel(since: Date): Promise<{ modelKey: string; calls: number; estimatedCalls: number; costUsd: number }[]> {
    const rows = await this.db.$queryRaw<{ model_key: string; calls: number; estimated_calls: number; cost_micro_usd: bigint | number }[]>`
      SELECT model_key, count(*)::int AS calls, count(*) FILTER (WHERE estimated)::int AS estimated_calls, COALESCE(sum(cost_micro_usd), 0)::bigint AS cost_micro_usd
      FROM ai_calls WHERE created_at >= ${since}
      GROUP BY model_key ORDER BY model_key`;
    return rows.map((r) => ({ modelKey: r.model_key, calls: r.calls, estimatedCalls: r.estimated_calls, costUsd: Number(r.cost_micro_usd) / 1_000_000 }));
  }

  async itemCalls(itemIds: readonly string[]): Promise<Map<string, ItemCallUsage>> {
    if (itemIds.length === 0) return new Map();
    const rows = await this.db.$queryRaw<{ item_id: string; input_tokens: number; output_tokens: number; estimated: boolean }[]>`
      SELECT item_id::text, COALESCE(sum(input_tokens), 0)::int AS input_tokens, COALESCE(sum(output_tokens), 0)::int AS output_tokens,
        bool_or(estimated) AS estimated
      FROM ai_calls WHERE item_id = ANY(${[...itemIds]}::uuid[])
      GROUP BY item_id`;
    return new Map(rows.map((r) => [r.item_id, { inputTokens: r.input_tokens, outputTokens: r.output_tokens, estimated: r.estimated }]));
  }

  async costByUserDay(since: Date): Promise<UserDayCost[]> {
    const rows = await this.db.$queryRaw<{ user_id: string; day: string; calls: number; estimated_calls: number; cost_micro_eur: bigint | number }[]>`
      SELECT user_id, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day, count(*)::int AS calls,
        count(*) FILTER (WHERE estimated)::int AS estimated_calls, COALESCE(sum(cost_micro_eur), 0)::bigint AS cost_micro_eur
      FROM ai_calls WHERE created_at >= ${since} AND user_id IS NOT NULL
      GROUP BY 1, 2 ORDER BY 2, 1`;
    return rows.map((r) => ({ userId: r.user_id, day: r.day, calls: r.calls, estimatedCalls: r.estimated_calls, costMicroEur: Number(r.cost_micro_eur) }));
  }
}
