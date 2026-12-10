import type { DbClient } from '@ellie/db';
import type { AiCostStats } from '@ellie/mod-ai-usage/contracts';
import type { CustomPlanMembers, UsageChargeReader } from '@ellie/mod-custom-plans/contracts';
import type { ModelSource } from '@ellie/mod-models/contracts';
import type { UsageReportDto } from '../contracts';
import { buildUsageReport, monthOf, monthRange, type UsageItem } from '../domain/usage-report';

const HOUR = 3_600_000;

export interface UsageReportDeps {
  db: DbClient;
  charges: UsageChargeReader;
  customPlans: CustomPlanMembers;
  models: ModelSource;
  /** Tokens and estimates per item, from the recorded AI calls (`ai_calls`). */
  aiCalls: AiCostStats;
  now?: () => Date;
}

/**
 * The signed-in user's usage per day of a UTC month (account page). Generation owns the items;
 * euros come from custom-plans' usage charges (charge id = item id). Three queries, whatever the
 * number of items.
 */
export class UsageReport {
  constructor(private readonly deps: UsageReportDeps) {}

  async forMonth(userId: string, month?: string): Promise<UsageReportDto> {
    const now = this.deps.now?.() ?? new Date();
    const selected = month ?? monthOf(now);
    const { from, to } = monthRange(selected);
    const [items, charges, members, models, first, costs] = await Promise.all([
      this.items(userId, from, to),
      // A charge is written in the item's transaction; the hour of slack only guards the month's edges.
      this.deps.charges.capturedBetween(userId, new Date(from.getTime() - HOUR), new Date(to.getTime() + HOUR)),
      this.deps.customPlans.withPlan([userId]),
      this.deps.models.list({ capability: 'image', includeDisabled: true }),
      this.deps.db.generationItem.findFirst({ where: { userId }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } }),
      this.deps.charges.monthCosts(userId, selected),
    ]);
    return buildUsageReport({
      month: selected,
      now,
      items,
      charges,
      // The registry lists models by sortOrder: that position gives each model a stable chart colour.
      models: new Map(models.map((m, order) => [m.key, { name: m.displayName, order }])),
      customPlan: members.has(userId),
      firstMonth: first ? monthOf(first.createdAt) : null,
      costs,
    });
  }

  /**
   * Items created in [from, to) with their job's type/purpose/model. Tokens come from the recorded
   * AI calls (the ones the price was computed from); items from before calls were recorded fall
   * back to their attempts' tokens.
   */
  private async items(userId: string, from: Date, to: Date): Promise<UsageItem[]> {
    const rows = await this.deps.db.$queryRaw<Omit<UsageItem, 'estimated'>[]>`
      SELECT i.id::text AS id, i.created_at AS "createdAt", i.status, j.type AS "jobType", j.purpose,
        (i.revision_of_item_id IS NOT NULL) AS "isRevision", j.model_key AS "modelKey", i.credit_tenths AS "creditTenths",
        COALESCE(a.input_tokens, 0)::int AS "inputTokens", COALESCE(a.output_tokens, 0)::int AS "outputTokens"
      FROM generation_items i
      JOIN generation_jobs j ON j.id = i.job_id
      LEFT JOIN LATERAL (
        SELECT SUM(input_tokens) AS input_tokens, SUM(output_tokens) AS output_tokens
        FROM generation_attempts WHERE item_id = i.id
      ) a ON true
      WHERE i.user_id = ${userId} AND i.created_at >= ${from} AND i.created_at < ${to}`;
    const calls = await this.deps.aiCalls.itemCalls(rows.map((r) => r.id));
    return rows.map((row) => {
      const call = calls.get(row.id);
      return call ? { ...row, inputTokens: call.inputTokens, outputTokens: call.outputTokens, estimated: call.estimated } : { ...row, estimated: false };
    });
  }
}
