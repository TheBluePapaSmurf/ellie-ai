import { describe, expect, it } from 'vitest';
import type { ModelSpec } from '@ellie/mod-models/contracts';
import { loadSeedModels } from '@ellie/mod-models/server';
import { loadSeedPresets } from '@ellie/mod-prompt-library/server';
import { findTemplate } from '@ellie/mod-templates/contracts';
import { ENGINE_VERSION, MAX_REVISION_INSTRUCTION } from '../contracts';
import { PromptEngine } from '../domain/prompt-engine';

const presets = loadSeedPresets();
const models = loadSeedModels();
const FLARE = models.find((m) => m.key === 'openai-gpt-image-2-5-flare')!;
const engine = new PromptEngine();

const source = engine.build(
  {
    template: findTemplate('product-only')!,
    model: FLARE,
    product: { name: 'Glow Serum', brand: 'Lumi', description: null, priceCents: null, brandStyle: null, referenceImageIds: ['p1', 'p2'] },
    avatar: null,
    aspectRatio: '9:16',
    quality: 'standard',
    text: { mode: 'none' },
  },
  presets,
);

describe('revisions', () => {
  it('regenerate keeps the prompt and references (a new take of the same request)', () => {
    const spec = engine.revise(source, { mode: 'regenerate' }, FLARE);
    expect(spec.positive).toBe(source.positive);
    expect(spec.references).toEqual(source.references);
    expect(spec.layerTrace.at(-1)).toBe('revision:regenerate');
    expect(spec.engineVersion).toBe(ENGINE_VERSION);
  });

  it('adjust puts the finished image first and keeps the product references after it', () => {
    const spec = engine.revise(source, { mode: 'adjust', instruction: 'make the background lighter', sourceImageId: 'asset-1' }, FLARE);
    expect(spec.references.map((r) => r.role)).toEqual(['EDIT_SOURCE', 'PRODUCT_REFERENCE', 'PRODUCT_REFERENCE']);
    expect(spec.references[0]!.imageId).toBe('asset-1');
    expect(spec.positive).toContain('Change: make the background lighter');
    expect(spec.positive).toMatch(/Keep everything else exactly as it is/);
    expect(spec.positive).toMatch(/reference photos of the product/);
    expect(spec.params).toEqual(source.params);
  });

  it('adjusting a version replaces its edit source and stays within the model reference limit', () => {
    const first = engine.revise(source, { mode: 'adjust', instruction: 'warmer light', sourceImageId: 'asset-1' }, FLARE);
    const small = { ...FLARE, maxReferenceImages: 2 } as ModelSpec;
    const second = engine.revise(first, { mode: 'adjust', instruction: 'add a plant', sourceImageId: 'asset-2' }, small);
    expect(second.references).toEqual([
      { role: 'EDIT_SOURCE', imageId: 'asset-2' },
      { role: 'PRODUCT_REFERENCE', imageId: 'p1' },
    ]);
  });

  it('refuses an empty or too long change, and models that cannot edit', () => {
    expect(() => engine.revise(source, { mode: 'adjust', instruction: '  ', sourceImageId: 'a' }, FLARE)).toThrow(/Describe what should change/);
    expect(() => engine.revise(source, { mode: 'adjust', instruction: 'x'.repeat(MAX_REVISION_INSTRUCTION + 1), sourceImageId: 'a' }, FLARE)).toThrow(/under/);
    const noEdit = { ...FLARE, capabilities: ['image'] } as ModelSpec;
    expect(() => engine.revise(source, { mode: 'adjust', instruction: 'brighter', sourceImageId: 'a' }, noEdit)).toThrow(/can’t adjust images/);
    expect(engine.revise(source, { mode: 'regenerate' }, noEdit).positive).toBe(source.positive);
  });
});
