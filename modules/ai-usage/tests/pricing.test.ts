import { describe, expect, it, vi } from 'vitest';
import { FakeTextAdapter, ProviderError, TextModelRegistry, type TextModelAdapter } from '@ellie/ai-providers';
import type { AiCallInput, AiCallLog } from '../contracts';
import { estimateImageUsd, priceCall, toMicroEur } from '../domain/pricing';
import { MeteredTextModels } from '../server/metered-adapters';

const costs = {
  direct: { textInput: 5, imageInput: 8, audioInput: 0, output: 30 },
  batch: { textInput: 2.5, imageInput: 4, audioInput: 0, output: 15 },
  typical: { inputTokens: 1_100, outputTokens: 250 },
};
const usage = { inputTokens: 1_000, inputTextTokens: 600, inputImageTokens: 400, outputTokens: 250 };

describe('priceCall', () => {
  it('prices a call from its tokens (direct or batch price list)', () => {
    // 600 × $5 + 400 × $8 + 250 × $30 per 1M = $0.0137
    expect(priceCall({ usage, costs, delivery: 'direct', uncertain: false, recentAverageUsd: 1 })).toEqual({ costUsd: expect.closeTo(0.0137, 6), estimated: false });
    expect(priceCall({ usage, costs, delivery: 'batch', uncertain: false, recentAverageUsd: null }).costUsd).toBeCloseTo(0.00685, 6);
  });

  it('without tokens: the recent average, else the typical call, marked as an estimate', () => {
    expect(priceCall({ usage: { outputTokens: 250 }, costs, delivery: 'direct', uncertain: false, recentAverageUsd: 0.015 })).toEqual({ costUsd: 0.015, estimated: true, reason: 'no-tokens' });
    expect(priceCall({ costs, delivery: 'direct', uncertain: false, recentAverageUsd: null }).costUsd).toBeCloseTo((1_100 * 8 + 250 * 30) / 1e6, 6);
  });

  it('an uncertain call is always an estimate, even if counts were passed', () => {
    expect(priceCall({ usage, costs, delivery: 'direct', uncertain: true, recentAverageUsd: 0.02 })).toEqual({ costUsd: 0.02, estimated: true, reason: 'uncertain' });
  });

  it('a model without costs prices at 0 and says so', () => {
    expect(priceCall({ usage, costs: null, delivery: 'direct', uncertain: false, recentAverageUsd: null })).toEqual({ costUsd: 0, estimated: true, reason: 'no-costs' });
  });

  it('converts to whole micro-euros', () => {
    expect(toMicroEur(0.0137, 0.9)).toBe(12_330);
  });
});

describe('MeteredTextModels', () => {
  const meta = { modelKey: 'openai-text-luna', userId: 'u1', kind: 'headline' };
  const setup = (adapter: TextModelAdapter) => {
    const calls: AiCallInput[] = [];
    const log: AiCallLog = { record: async (call) => (calls.push(call), { costUsd: 0, costMicroEur: 0, estimated: false }) };
    const models = new MeteredTextModels(new TextModelRegistry([], adapter), log, { warn: vi.fn() });
    return { calls, adapter: models.get('openai') };
  };
  const request = { providerModelId: 'luna', system: 's', prompt: 'p', responseSchema: {} };
  const openai = (generateJson: TextModelAdapter['generateJson']): TextModelAdapter => ({ provider: 'openai', generateJson });

  it('records a successful call with its tokens and who it was for', async () => {
    const { calls, adapter } = setup(openai(async () => ({ json: {}, usage: { inputTokens: 10, outputTokens: 5 } })));
    await adapter.generateJson(request, { meta });
    expect(calls).toEqual([{ userId: 'u1', kind: 'headline', modelKey: 'openai-text-luna', outcome: 'succeeded', usage: { inputTokens: 10, outputTokens: 5 } }]);
  });

  it('records a billed but unusable answer, an uncertain call as an estimate, and nothing for a refused call', async () => {
    const billed = setup(openai(async () => { throw new ProviderError('openai', 'unavailable', 'no JSON', { usage: { inputTokens: 10, outputTokens: 5 } }); }));
    await expect(billed.adapter.generateJson(request, { meta })).rejects.toThrow('no JSON');
    expect(billed.calls).toMatchObject([{ outcome: 'succeeded', usage: { inputTokens: 10, outputTokens: 5 } }]);

    const lost = setup(openai(async () => { throw new ProviderError('openai', 'uncertain', 'timeout'); }));
    await expect(lost.adapter.generateJson(request, { meta })).rejects.toThrow('timeout');
    expect(lost.calls).toMatchObject([{ outcome: 'uncertain', usage: undefined }]);

    const refused = setup(openai(async () => { throw new ProviderError('openai', 'rate_limited', '429'); }));
    await expect(refused.adapter.generateJson(request, { meta })).rejects.toThrow('429');
    expect(refused.calls).toEqual([]);
  });

  it('an unknown kind is recorded as other, and a broken log never fails the call', async () => {
    const { calls, adapter } = setup(new FakeTextAdapter(() => ({ ok: true })));
    await adapter.generateJson(request, { meta: { ...meta, kind: 'mystery' } });
    expect(calls[0]).toMatchObject({ kind: 'other' });

    const warn = vi.fn();
    const broken = new MeteredTextModels(new TextModelRegistry([], new FakeTextAdapter(() => ({ ok: true }))), { record: async () => { throw new Error('db down'); } }, { warn });
    await expect(broken.get('openai').generateJson(request, { meta })).resolves.toMatchObject({ json: { ok: true } });
    expect(warn).toHaveBeenCalled();
  });
});

describe('estimateImageUsd', () => {
  const typical = 0.03;
  it('takes the most specific level with enough samples, plus headroom', () => {
    const levels = [
      { averageUsd: 0.05, samples: 2 }, // exact match: too few
      { averageUsd: 0.02, samples: 5 }, // same format/quality
      { averageUsd: 0.04, samples: 50 },
    ];
    expect(estimateImageUsd(levels, typical, 1.2, 3)).toEqual({ usd: 0.024, basis: 'history' });
  });
  it('falls back to the typical call, and to nothing without costs', () => {
    expect(estimateImageUsd([{ averageUsd: null, samples: 0 }], typical, 1.2, 3)).toEqual({ usd: 0.036, basis: 'typical' });
    expect(estimateImageUsd([], null, 1.2, 3)).toEqual({ usd: null, basis: 'none' });
  });
});
