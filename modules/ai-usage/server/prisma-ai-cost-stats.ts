import type { DbClient } from '@ellie/db';
import type { AiCostStats } from '../contracts';

export class PrismaAiCostStats implements AiCostStats {
  constructor(private readonly db: DbClient) {}

  async costByModel(since: Date): Promise<{ modelKey: string; calls: number; estimatedCalls: number; costUsd: number }[]> {
    const rows = await this.db.$queryRaw<{ model_key: string; calls: number; estimated_calls: number; cost_micro_usd: bigint | number }[]>`
      SELECT model_key, count(*)::int AS calls, count(*) FILTER (WHERE estimated)::int AS estimated_calls, COALESCE(sum(cost_micro_usd), 0)::bigint AS cost_micro_usd
      FROM ai_calls WHERE created_at >= ${since}
      GROUP BY model_key ORDER BY model_key`;
    return rows.map((r) => ({ modelKey: r.model_key, calls: r.calls, estimatedCalls: r.estimated_calls, costUsd: Number(r.cost_micro_usd) / 1_000_000 }));
  }
}
