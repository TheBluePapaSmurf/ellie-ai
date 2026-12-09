import { describe, expect, it } from 'vitest';
import type { CapturedChargeRow } from '@ellie/mod-custom-plans/contracts';
import type { ItemTokensRow } from '@ellie/mod-generation/contracts';
import type { ModelSpec } from '@ellie/mod-models/contracts';
import { tallyOvercharge } from '../domain/overcharge';

// $50 per 1M input tokens, $10 per 1M output; batch half. Typical call: 1,000 in + 1,000 out = $0.06.
const flare = {
  params: {
    costs: {
      direct: { textInput: 50, imageInput: 50, audioInput: 0, output: 10 },
      batch: { textInput: 25, imageInput: 25, audioInput: 0, output: 5 },
      typical: { inputTokens: 1_000, outputTokens: 1_000 },
    },
  },
} as unknown as ModelSpec;
const models = new Map([['flare', flare], ['mystery', { params: {} } as unknown as ModelSpec]]);

// Charges from before real cloud costs carry the 5% hosting surcharge (overheadBps 500).
const charge = (itemId: string, userId: string, priceMicros: number, modelKey = 'flare', overheadBps = 500): CapturedChargeRow => ({ itemId, userId, modelKey, priceMicros, fxRate: 0.9, marginBps: 1000, overheadBps });
const tokens = (itemId: string, inputTokens: number | null, outputTokens: number | null, delivery: 'direct' | 'batch' = 'direct'): ItemTokensRow => ({ itemId, modelKey: 'flare', delivery, inputTokens, outputTokens });

describe('overcharge check (custom plans: charged vs tokens + 5%)', () => {
  it('prices each image from its own tokens at the rate it was charged, + 5%', () => {
    // 400 in + 200 out = $0.022 → €0.0198 → +5% = €0.02079. Charged €0.0567 (old estimate + 10% margin).
    const [a] = tallyOvercharge([charge('i1', 'u1', 56_700)], [tokens('i1', 400, 200)], models);
    expect(a).toEqual({ userId: 'u1', images: 1, chargedMicros: 56_700, fairMicros: 20_790, estimatedImages: 0 });
  });

  it('charges made since real cloud costs are checked against their tokens alone (no 5%)', () => {
    const [a] = tallyOvercharge([charge('i1', 'u1', 19_800, 'flare', 0)], [tokens('i1', 400, 200)], models);
    expect(a).toMatchObject({ chargedMicros: 19_800, fairMicros: 19_800 }); // $0.022 × 0.9
  });

  it('uses batch rates for batch images', () => {
    const [a] = tallyOvercharge([charge('i1', 'u1', 30_000)], [tokens('i1', 400, 200, 'batch')], models);
    expect(a!.fairMicros).toBe(Math.round(0.011 * 0.9 * 1.05 * 1e6));
  });

  it('without token counts: the typical call, counted as estimated; without a cost price: no claim', () => {
    const [a] = tallyOvercharge(
      [charge('i1', 'u1', 70_000), charge('i2', 'u1', 12_345, 'mystery')],
      [tokens('i1', null, null)],
      models,
    );
    expect(a).toEqual({ userId: 'u1', images: 2, chargedMicros: 82_345, fairMicros: 56_700 + 12_345, estimatedImages: 1 });
  });

  it('sums per customer, most overcharged first', () => {
    const rows = tallyOvercharge(
      [charge('i1', 'low', 21_000), charge('i2', 'high', 80_000), charge('i3', 'high', 60_000)],
      [tokens('i1', 400, 200), tokens('i2', 400, 200), tokens('i3', 400, 200)],
      models,
    );
    expect(rows.map((r) => [r.userId, r.images, r.chargedMicros - r.fairMicros])).toEqual([
      ['high', 2, 140_000 - 2 * 20_790],
      ['low', 1, 210],
    ]);
  });
});
