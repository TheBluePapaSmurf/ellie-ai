import { usagePriceMicros, type CapturedChargeRow } from '@ellie/mod-custom-plans/contracts';
import type { ItemTokensRow } from '@ellie/mod-generation/contracts';
import { estimatedImageCostUsd, modelCosts, ratesFor, tokenCostUsd, type ModelSpec } from '@ellie/mod-models/contracts';

export interface OverchargeTally {
  userId: string;
  images: number;
  chargedMicros: number;
  fairMicros: number;
  estimatedImages: number;
}

/**
 * What each custom-plan customer was charged versus what its tokens would have been, per charge at
 * the rate and hosting surcharge it was priced at (5% before real cloud costs, none since). Pure: the controller reads the rows. A charge without token counts is
 * priced at the model's typical call (counted in `estimatedImages`); a model without costs keeps
 * its charged price (no claim either way).
 */
export function tallyOvercharge(
  charges: readonly CapturedChargeRow[],
  tokens: readonly ItemTokensRow[],
  models: ReadonlyMap<string, Pick<ModelSpec, 'params'>>,
): OverchargeTally[] {
  const byItem = new Map(tokens.map((t) => [t.itemId, t]));
  const tallies = new Map<string, OverchargeTally>();
  for (const charge of charges) {
    const tally = tallies.get(charge.userId) ?? { userId: charge.userId, images: 0, chargedMicros: 0, fairMicros: 0, estimatedImages: 0 };
    tallies.set(charge.userId, tally);
    const used = byItem.get(charge.itemId);
    const spec = models.get(used?.modelKey ?? charge.modelKey);
    const costs = spec ? modelCosts(spec) : null;
    const delivery = used?.delivery ?? 'direct';
    let usd: number | null = null;
    if (costs && used && used.inputTokens !== null && used.outputTokens !== null) {
      usd = tokenCostUsd({ inputTokens: used.inputTokens, outputTokens: used.outputTokens }, ratesFor(costs, delivery));
    }
    if (usd === null && spec) {
      usd = estimatedImageCostUsd(spec, delivery);
      if (usd !== null) tally.estimatedImages += 1;
    }
    tally.images += 1;
    tally.chargedMicros += charge.priceMicros;
    tally.fairMicros += usd === null ? charge.priceMicros : usagePriceMicros(usd, { fxRate: charge.fxRate, overheadBps: charge.overheadBps });
  }
  return [...tallies.values()].sort((a, b) => b.chargedMicros - b.fairMicros - (a.chargedMicros - a.fairMicros));
}
