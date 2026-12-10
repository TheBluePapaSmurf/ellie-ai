import { ratesFor, tokenCostUsd, typicalCostUsd, type Delivery, type ModelCosts, type TokenUsage } from '@ellie/mod-models/contracts';

export interface PricedCall {
  costUsd: number;
  estimated: boolean;
  /** Why it's an estimate (for the log); undefined when priced from tokens. */
  reason?: 'no-tokens' | 'uncertain' | 'no-costs';
}

/**
 * The cost of one call: from its tokens when the provider reported them; otherwise the recent
 * average of the same model/kind/format/quality, else the model's typical call, else 0 (no
 * costs set). An uncertain call never has token counts, so it's always an estimate.
 */
export function priceCall(args: {
  usage?: TokenUsage;
  costs: ModelCosts | null;
  delivery: Delivery;
  uncertain: boolean;
  /** Average USD of recent priced calls like this one; null = none. */
  recentAverageUsd: number | null;
}): PricedCall {
  const { costs, delivery } = args;
  if (!costs) return { costUsd: 0, estimated: true, reason: 'no-costs' };
  const fromTokens = args.uncertain ? null : tokenCostUsd(args.usage, ratesFor(costs, delivery));
  if (fromTokens !== null) return { costUsd: fromTokens, estimated: false };
  return {
    costUsd: args.recentAverageUsd ?? typicalCostUsd(costs, delivery),
    estimated: true,
    reason: args.uncertain ? 'uncertain' : 'no-tokens',
  };
}

/** USD → whole micro-euros. */
export const toMicroEur = (usd: number, fxRate: number): number => Math.round(usd * fxRate * 1_000_000);
export const toMicroUsd = (usd: number): number => Math.round(usd * 1_000_000);

/** One level of history: its average (USD) and how many priced calls it rests on. */
export interface HistoryLevel {
  averageUsd: number | null;
  samples: number;
}

/**
 * The up-front estimate of an image: the most specific level of recent history with enough
 * samples (exact match → same format/quality → same model), else the typical call; plus headroom.
 */
export function estimateImageUsd(
  levels: readonly HistoryLevel[],
  typicalUsd: number | null,
  headroom: number,
  minSamples: number,
): { usd: number | null; basis: 'history' | 'typical' | 'none' } {
  const level = levels.find((l) => l.averageUsd !== null && l.samples >= minSamples);
  if (level) return { usd: level.averageUsd! * headroom, basis: 'history' };
  if (typicalUsd !== null) return { usd: typicalUsd * headroom, basis: 'typical' };
  return { usd: null, basis: 'none' };
}
