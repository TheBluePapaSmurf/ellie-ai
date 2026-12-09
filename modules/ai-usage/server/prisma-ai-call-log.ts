import { newId } from '@ellie/core';
import type { DbClient } from '@ellie/db';
import { modelCosts, type Delivery, type ModelSource } from '@ellie/mod-models/contracts';
import type { Logger } from '@ellie/observability';
import { ESTIMATE_WINDOW_DAYS, type AiCallCost, type AiCallInput, type AiCallLog } from '../contracts';
import { priceCall, toMicroEur, toMicroUsd } from '../domain/pricing';

export interface PrismaAiCallLogDeps {
  db: DbClient;
  models: ModelSource;
  /** Euros per US dollar. */
  fxRate: number;
  logger: Pick<Logger, 'warn'>;
  now?: () => Date;
}

/**
 * Records every billed AI call with its cost, priced from the model's token rates. A call without
 * token counts gets the recent average of like calls (same model, kind, format, quality, price list),
 * else the model's typical call, is marked `estimated` and logged. A generation attempt is
 * recorded once: a redelivered job returns the cost stored the first time.
 */
export class PrismaAiCallLog implements AiCallLog {
  constructor(private readonly deps: PrismaAiCallLogDeps) {}

  async record(call: AiCallInput): Promise<AiCallCost> {
    const { db, fxRate } = this.deps;
    if (call.attemptId) {
      const existing = await db.aiCall.findUnique({ where: { attemptId: call.attemptId }, select: { costMicroUsd: true, costMicroEur: true, estimated: true } });
      if (existing) return { costUsd: existing.costMicroUsd / 1_000_000, costMicroEur: existing.costMicroEur, estimated: existing.estimated };
    }

    const delivery: Delivery = call.delivery ?? 'direct';
    const model = await this.deps.models.get(call.modelKey).catch(() => null);
    const costs = model ? modelCosts(model) : null;
    const uncertain = call.outcome === 'uncertain';
    const hasTokens = call.usage?.inputTokens !== undefined && call.usage?.outputTokens !== undefined;
    const recentAverageUsd = costs && (uncertain || !hasTokens) ? await this.recentAverageUsd(call, delivery) : null;
    const priced = priceCall({ usage: call.usage, costs, delivery, uncertain, recentAverageUsd });
    if (priced.estimated) {
      this.deps.logger.warn(
        { modelKey: call.modelKey, kind: call.kind, itemId: call.itemId, reason: priced.reason, costUsd: priced.costUsd, fromAverage: recentAverageUsd !== null },
        'AI call priced as an estimate',
      );
    }

    const costMicroUsd = toMicroUsd(priced.costUsd);
    const costMicroEur = toMicroEur(priced.costUsd, fxRate);
    const usage = call.usage;
    await db.aiCall.createMany({
      data: [
        {
          id: newId(),
          userId: call.userId,
          kind: call.kind,
          modelKey: call.modelKey,
          outcome: call.outcome,
          delivery,
          itemId: call.itemId ?? null,
          attemptId: call.attemptId ?? null,
          aspectRatio: call.aspectRatio ?? null,
          quality: call.quality ?? null,
          referenceCount: call.referenceCount ?? null,
          inputTokens: usage?.inputTokens ?? null,
          inputTextTokens: usage?.inputTextTokens ?? null,
          inputImageTokens: usage?.inputImageTokens ?? null,
          inputAudioTokens: usage?.inputAudioTokens ?? null,
          outputTokens: usage?.outputTokens ?? null,
          costMicroUsd,
          costMicroEur,
          fxRate,
          estimated: priced.estimated,
          createdAt: this.now(),
        },
      ],
      skipDuplicates: true, // the attempt's unique index: a concurrent duplicate is dropped
    });
    return { costUsd: costMicroUsd / 1_000_000, costMicroEur, estimated: priced.estimated };
  }

  /** Average USD of the last days' calls like this one that were priced from tokens. */
  private async recentAverageUsd(call: AiCallInput, delivery: Delivery): Promise<number | null> {
    const since = new Date(this.now().getTime() - ESTIMATE_WINDOW_DAYS * 86_400_000);
    const result = await this.deps.db.aiCall.aggregate({
      where: {
        modelKey: call.modelKey,
        kind: call.kind,
        delivery,
        aspectRatio: call.aspectRatio ?? null,
        quality: call.quality ?? null,
        estimated: false,
        createdAt: { gte: since },
      },
      _avg: { costMicroUsd: true },
    });
    const avg = result._avg.costMicroUsd;
    return avg === null ? null : avg / 1_000_000;
  }

  private now(): Date {
    return (this.deps.now ?? (() => new Date()))();
  }
}
