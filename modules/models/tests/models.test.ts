import { describe, expect, it, vi } from 'vitest';
import { ValidationError } from '@ellie/core';
import { estimatedImageCostUsd, modelCosts, providerParams, ratesFor, tokenCostUsd, typicalCostUsd, type ModelSpec } from '../contracts';
import { assertModelSupports, batchCreditCost, creditCostFor, supportsReferenceRole } from '../domain/model-rules';
import { ModelRegistry } from '../server/model-registry';
import { SeedModels } from '../server/seed-models';
import seed from '../seed/models.json';

const models = SeedModels.parse(seed);
const flare = models.find((m) => m.key === 'openai-gpt-image-2-5-flare')!;

describe('seed data', () => {
  it('is valid, with unique keys, OpenAI only (no Gemini for images or text)', () => {
    expect(new Set(models.map((m) => m.key)).size).toBe(models.length);
    expect(models.some((m) => m.provider === 'openai' && m.enabled)).toBe(true);
    expect(models.filter((m) => m.provider !== 'openai')).toEqual([]);
  });

  it('gives every image model formats and prices, and has a text model for planning', () => {
    for (const m of models.filter((m) => m.capabilities.includes('image'))) {
      expect(m.aspectRatios.length, m.key).toBeGreaterThan(0);
      expect(m.qualityOptions.length, m.key).toBeGreaterThan(0);
    }
    expect(models.some((m) => m.capabilities.includes('text') && m.enabled)).toBe(true);
  });
});

describe('model rules', () => {
  it('charges half (rounded up) for batch delivery', () => {
    expect(creditCostFor(flare, 'standard', 'batch')).toBe(10);
    expect(creditCostFor(flare, 'standard', 'direct')).toBe(20);
    expect(batchCreditCost(75)).toBe(38);
    expect(batchCreditCost(20)).toBe(10);
  });

  it('allows adjusting (EDIT_SOURCE) only for models with the editing capability', () => {
    expect(supportsReferenceRole(flare, 'EDIT_SOURCE')).toBe(true);
    expect(supportsReferenceRole({ ...flare, capabilities: ['image'] }, 'EDIT_SOURCE')).toBe(false);
  });

  it('prices per quality and rejects unknown qualities', () => {
    expect(creditCostFor(flare, 'standard')).toBe(20);
    expect(() => creditCostFor(flare, 'ultra')).toThrow(ValidationError);
  });

  it('rejects unsupported aspect ratios and disabled models', () => {
    expect(() => assertModelSupports(flare, { aspectRatio: '9:16', quality: 'standard' })).not.toThrow();
    expect(() => assertModelSupports(flare, { aspectRatio: '2:1', quality: 'standard' })).toThrow();
    expect(() =>
      assertModelSupports({ ...flare, enabled: false }, { aspectRatio: '9:16', quality: 'standard' }),
    ).toThrow(/not available/);
  });

  it('treats the product reference as universal and other roles as opt-in', () => {
    const plain: ModelSpec = { ...flare, referenceRoles: [] };
    expect(supportsReferenceRole(plain, 'PRODUCT_REFERENCE')).toBe(true);
    expect(supportsReferenceRole(plain, 'AVATAR_IDENTITY_REFERENCE')).toBe(false);
  });
});

describe('ModelRegistry', () => {
  it('loads once, filters, sorts and refreshes after the TTL', async () => {
    let now = 0;
    const findMany = vi.fn(async () => models.map((m) => ({ ...m, id: m.key })));
    const registry = new ModelRegistry({ aiModel: { findMany } } as never, 1000, () => now);

    const [a, b] = await Promise.all([registry.list(), registry.list({ capability: 'image' })]);
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(a.map((m) => m.sortOrder)).toEqual([...a.map((m) => m.sortOrder)].sort((x, y) => x - y));
    expect(b.map((m) => m.key)).toEqual(a.filter((m) => m.capabilities.includes('image')).map((m) => m.key));
    expect(b.some((m) => m.capabilities.includes('text'))).toBe(false);

    now = 2000;
    await registry.get(flare.key);
    expect(findMany).toHaveBeenCalledTimes(2);
    await expect(registry.get('nope')).rejects.toThrow(/not found/);
  });

  it('never sends internal bookkeeping params to a provider', () => {
    expect(providerParams({ sizes: { '1:1': '1024x1024' }, costs: { direct: {} } })).toEqual({ sizes: { '1:1': '1024x1024' } });
  });
});

describe('token cost', () => {
  const direct = { textInput: 5, imageInput: 8, audioInput: 3, output: 30 };
  const costs = { direct, batch: { textInput: 2.5, imageInput: 4, audioInput: 0, output: 15 }, typical: { inputTokens: 1_000, outputTokens: 250 } };

  it('prices text, image and audio input and output separately', () => {
    // 400 × $5 + 600 × $8 + 250 × $30 per 1M
    expect(tokenCostUsd({ inputTokens: 1_000, inputTextTokens: 400, inputImageTokens: 600, outputTokens: 250 }, direct)).toBeCloseTo(0.0143, 6);
    expect(tokenCostUsd({ inputTokens: 500, inputAudioTokens: 500, outputTokens: 0 }, direct)).toBeCloseTo(0.0015, 6);
  });

  it('uses the batch price list for batch calls (direct when the model has none)', () => {
    const usage = { inputTokens: 1_000, inputTextTokens: 400, inputImageTokens: 600, outputTokens: 250 };
    expect(tokenCostUsd(usage, ratesFor(costs, 'batch'))).toBeCloseTo(0.00715, 6);
    expect(ratesFor({ ...costs, batch: null }, 'batch')).toBe(direct);
  });

  it('prices unsplit input at the highest input rate, and is unknown without token counts', () => {
    expect(tokenCostUsd({ inputTokens: 1_000, outputTokens: 0 }, direct)).toBeCloseTo(0.008, 6);
    // A split that doesn't add up is not trusted either.
    expect(tokenCostUsd({ inputTokens: 1_000, inputTextTokens: 10, outputTokens: 0 }, direct)).toBeCloseTo(0.008, 6);
    expect(tokenCostUsd({ outputTokens: 250 }, direct)).toBeNull();
    expect(tokenCostUsd(undefined, direct)).toBeNull();
  });

  it('estimates a typical call from the model settings', () => {
    expect(typicalCostUsd(costs, 'direct')).toBeCloseTo((1_000 * 8 + 250 * 30) / 1e6, 6);
    expect(typicalCostUsd(costs, 'batch')).toBeCloseTo((1_000 * 4 + 250 * 15) / 1e6, 6);
  });

  it('reads costs from the model params; every seeded model has them, nothing has a fixed price per image', () => {
    for (const m of models) {
      expect(modelCosts(m), m.key).not.toBeNull();
      expect(m.params.costPerImageUsd, m.key).toBeUndefined();
    }
    expect(estimatedImageCostUsd(flare)).toBeGreaterThan(0);
    expect(modelCosts({ params: { costs: { direct: { output: 30 } } } })).toBeNull();
  });
});
