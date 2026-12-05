import { describe, expect, it, vi } from 'vitest';
import { ValidationError } from '@ellie/core';
import { providerParams, type ModelSpec } from '../contracts';
import { assertModelSupports, batchCreditCost, creditCostFor, supportsReferenceRole } from '../domain/model-rules';
import { ModelRegistry } from '../server/model-registry';
import { SeedModels } from '../server/seed-models';
import seed from '../seed/models.json';

const models = SeedModels.parse(seed);
const flash = models.find((m) => m.key === 'google-gemini-3-1-flash-image')!;

describe('seed data', () => {
  it('is valid, with unique keys and at least one enabled model per provider', () => {
    expect(new Set(models.map((m) => m.key)).size).toBe(models.length);
    expect(models.some((m) => m.provider === 'openai' && m.enabled)).toBe(true);
    expect(models.some((m) => m.provider === 'google' && m.enabled)).toBe(true);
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
    expect(creditCostFor(flash, 'standard', 'batch')).toBe(20);
    expect(creditCostFor(flash, 'standard', 'direct')).toBe(40);
    expect(batchCreditCost(75)).toBe(38);
    expect(batchCreditCost(20)).toBe(10);
  });

  it('allows adjusting (EDIT_SOURCE) only for models with the editing capability', () => {
    expect(supportsReferenceRole(flash, 'EDIT_SOURCE')).toBe(true);
    expect(supportsReferenceRole({ ...flash, capabilities: ['image'] }, 'EDIT_SOURCE')).toBe(false);
  });

  it('prices per quality and rejects unknown qualities', () => {
    expect(creditCostFor(flash, 'standard')).toBe(40);
    expect(() => creditCostFor(flash, 'ultra')).toThrow(ValidationError);
  });

  it('rejects unsupported aspect ratios and disabled models', () => {
    expect(() => assertModelSupports(flash, { aspectRatio: '9:16', quality: 'standard' })).not.toThrow();
    expect(() => assertModelSupports(flash, { aspectRatio: '2:1', quality: 'standard' })).toThrow();
    expect(() =>
      assertModelSupports({ ...flash, enabled: false }, { aspectRatio: '9:16', quality: 'standard' }),
    ).toThrow(/not available/);
  });

  it('treats the product reference as universal and other roles as opt-in', () => {
    const plain: ModelSpec = { ...flash, referenceRoles: [] };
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
    await registry.get(flash.key);
    expect(findMany).toHaveBeenCalledTimes(2);
    await expect(registry.get('nope')).rejects.toThrow(/not found/);
  });

  it('never sends internal bookkeeping params to a provider', () => {
    expect(providerParams({ sizes: { '1:1': '1024x1024' }, costPerImageUsd: 0.08 })).toEqual({ sizes: { '1:1': '1024x1024' } });
  });
});
