import { describe, expect, it } from 'vitest';
import { ValidationError } from '@ellie/core';
import type { ModelSpec } from '@ellie/mod-models/contracts';
import { loadSeedModels } from '@ellie/mod-models/server';
import { loadSeedPresets } from '@ellie/mod-prompt-library/server';
import { findTemplate } from '@ellie/mod-templates/contracts';
import type { PromptInput, TextSettings } from '../contracts';
import { PromptEngine } from '../domain/prompt-engine';

const presets = loadSeedPresets();
const models = loadSeedModels();
const model = (key: string): ModelSpec => models.find((m) => m.key === key)!;
const OPENAI = model('openai-gpt-image-2');
const GOOGLE = model('google-gemini-3-1-flash-image');
const FLARE = model('openai-gpt-image-2-5-flare');
const productOnly = findTemplate('product-only')!;
const person = findTemplate('person-with-product')!;
const portrait = findTemplate('avatar-portrait')!;
const engine = new PromptEngine();

const base = (overrides: Partial<PromptInput> = {}): PromptInput => ({
  template: productOnly,
  model: OPENAI,
  product: {
    name: 'Vitamin C Glow Serum 30 ml',
    brand: 'Lumi Skin',
    description: 'Amber glass dropper bottle with a gold cap and a minimal white label.',
    referenceImageIds: ['img-front', 'img-back', 'img-label'],
  },
  aspectRatio: '9:16',
  quality: 'standard',
  text: { mode: 'none' },
  ...overrides,
});

const avatar = {
  name: 'Mia',
  attributes: { gender: 'gender-female', ageRange: 'age-25-34', ethnicity: 'ethnicity-east-asian', hairStyle: 'hair-long-wavy', outfit: 'outfit-casual' },
  referenceImageId: 'avatar-portrait',
};

const TEXT_MODES: Record<string, TextSettings> = {
  none: { mode: 'none' },
  'in-model': { mode: 'in-model', content: { headline: 'Glow in 7 days', price: '€19,99', cta: 'Shop now' } },
  overlay: { mode: 'overlay', content: { headline: 'Glow in 7 days' } },
};

describe('PromptEngine snapshots (template × provider × text mode)', () => {
  for (const template of [productOnly, person]) {
    for (const m of [OPENAI, GOOGLE]) {
      for (const [modeName, text] of Object.entries(TEXT_MODES)) {
        it(`${template.id} / ${m.provider} / ${modeName}`, () => {
          const spec = engine.build(
            base({ template, model: m, text, avatar: template.acceptsAvatar ? avatar : null }),
            presets,
          );
          expect(spec).toMatchSnapshot();
        });
      }
    }
  }
});

describe('PromptEngine behaviour', () => {
  it('is deterministic', () => {
    const input = base({ variation: { index: 3, seed: 'batch-1' } });
    expect(engine.build(input, presets)).toEqual(engine.build(input, presets));
  });

  it('uses template defaults for the first image and varies later ones, never user choices', () => {
    const first = engine.build(base({ template: person, variation: { index: 0, seed: 's' } }), presets);
    expect(first.scene).toMatchObject(person.defaults);

    const scenes = Array.from({ length: 12 }, (_, i) =>
      engine.build(base({ template: person, overrides: { lighting: 'dramatic' }, variation: { index: i + 1, seed: 's' } }), presets).scene,
    );
    expect(new Set(scenes.map((s) => s.poses)).size).toBeGreaterThan(1);
    expect(scenes.every((s) => s.lighting === 'dramatic')).toBe(true);
  });

  it('leaves open scene choices to the model (automatic), and only those', () => {
    const auto = engine.build(base(), presets);
    expect(auto.autoScene).toEqual(['lighting', 'camera', 'lenses', 'composition', 'environments']);
    expect(auto.scene).toEqual({ styles: 'ugc' });
    expect(auto.layerTrace).toContain('art-direction');
    expect(auto.positive).toContain('Choose the camera angle and distance, lens and framing');
    expect(auto.positive).toContain('Choose a real, specific setting');

    const chosen = engine.build(base({ overrides: { camera: 'top-down', lenses: '35mm', composition: 'centered', environments: 'kitchen', lighting: 'natural' } }), presets);
    expect(chosen.autoScene).toBeUndefined();
    expect(chosen.layerTrace).not.toContain('art-direction');

    const lightOnly = engine.build(base({ overrides: { lighting: 'natural' } }), presets);
    expect(lightOnly.positive).not.toContain('Choose natural, believable light');

    // Later images of a set get a different shot idea; the same seed and index give the same one.
    const ideas = Array.from({ length: 8 }, (_, i) => engine.build(base({ variation: { index: i + 1, seed: 's' } }), presets).positive);
    expect(new Set(ideas).size).toBeGreaterThan(1);
    expect(engine.build(base({ variation: { index: 3, seed: 's' } }), presets).positive).toBe(ideas[2]);
  });

  it('ignores overrides for categories the template does not allow', () => {
    const spec = engine.build(base({ overrides: { poses: 'sitting' } }), presets);
    expect(spec.scene.poses).toBeUndefined();
  });

  it('adds an identity reference only for models validated for it, within the reference limit', () => {
    const withFlare = engine.build(base({ template: person, model: FLARE, avatar }), presets);
    expect(withFlare.references.map((r) => r.role)).toEqual([
      'PRODUCT_REFERENCE',
      'PRODUCT_REFERENCE',
      'PRODUCT_REFERENCE',
      'AVATAR_IDENTITY_REFERENCE',
    ]);

    const withPlain = engine.build(base({ template: person, model: OPENAI, avatar }), presets);
    expect(withPlain.references.every((r) => r.role === 'PRODUCT_REFERENCE')).toBe(true);
    expect(withPlain.positive).toContain('a woman');

    const tight = engine.build(
      base({ template: person, model: { ...FLARE, maxReferenceImages: 2 }, avatar }),
      presets,
    );
    expect(tight.references).toHaveLength(2);
    expect(tight.references.at(-1)?.role).toBe('AVATAR_IDENTITY_REFERENCE');
  });

  it('sends at most 4 product photos, cover first, even when the product has 9', () => {
    const nine = Array.from({ length: 9 }, (_, i) => `img-${i}`);
    const spec = engine.build(
      base({ model: { ...OPENAI, maxReferenceImages: 16 }, product: { ...base().product!, referenceImageIds: nine } }),
      presets,
    );
    expect(spec.references.map((r) => r.imageId)).toEqual(['img-0', 'img-1', 'img-2', 'img-3']);
  });

  it('with a product look: only the cover as reference, the look in the prompt', () => {
    const look = 'An amber glass dropper bottle with a gold cap and a white label reading "GLOW"; the back label lists ingredients in small black text.';
    const nine = Array.from({ length: 9 }, (_, i) => `img-${i}`);
    const spec = engine.build(
      base({ model: { ...OPENAI, maxReferenceImages: 16 }, product: { ...base().product!, referenceImageIds: nine, look } }),
      presets,
    );
    expect(spec.references).toEqual([{ role: 'PRODUCT_REFERENCE', imageId: 'img-0' }]);
    expect(spec.positive).toContain(look);
    expect(spec.positive).toContain('Sides not visible in the photo follow the description');
    expect(spec).toMatchSnapshot();
  });

  it('with a product look but no photo: the description alone keeps the product', () => {
    const look = 'A matte white tin with a green lid and a small leaf logo on the front, filled with bright green powder.';
    const spec = engine.build(base({ product: { ...base().product!, referenceImageIds: [], look } }), presets);
    expect(spec.references).toEqual([]);
    expect(spec.positive).toContain(look);
    expect(spec.positive).toContain('The product must match this description exactly');
  });

  it('keeps the person and product references together: avatar portrait + the cover', () => {
    const spec = engine.build(
      base({ template: person, model: FLARE, avatar, product: { ...base().product!, look: 'A small amber bottle with a gold cap and a white label.' } }),
      presets,
    );
    expect(spec.references.map((r) => r.role).sort()).toEqual(['AVATAR_IDENTITY_REFERENCE', 'PRODUCT_REFERENCE']);
  });

  it('keeps the product-only template free of people', () => {
    const spec = engine.build(base(), presets);
    expect(spec.negative).toContain('people');
    expect(spec.layerTrace).not.toContain('avatar-consistency');
  });

  it('handles text modes', () => {
    const none = engine.build(base(), presets);
    expect(none.negative).toContain('added captions or lettering or overlaid text (text printed on the product itself is fine)');

    const inModel = engine.build(base({ text: TEXT_MODES['in-model']! }), presets);
    expect(inModel.positive).toContain('"Glow in 7 days"');
    expect(inModel.positive).toContain('"€19,99"');
    expect(inModel.negative).not.toContain('overlaid text');

    const overlay = engine.build(base({ text: TEXT_MODES.overlay! }), presets);
    expect(overlay.positive).toContain('Do not render any text yourself');
  });

  it('includes the user’s own description after the scene, without letting it replace the product rules', () => {
    const plain = engine.build(base(), presets);
    expect(plain.layerTrace).not.toContain('brief');

    const spec = engine.build(base({ brief: '  Black Friday deal:\n 6 jars for €10  ' }), presets);
    expect(spec.layerTrace).toContain('brief');
    expect(spec.positive).toContain('"Black Friday deal: 6 jars for €10"');
    expect(spec.positive.indexOf('Black Friday')).toBeGreaterThan(spec.positive.indexOf('About the product'));
    expect(spec.positive).toContain('never change the product itself');
    expect(engine.build(base({ brief: 'x'.repeat(5000) }), presets).positive).not.toContain('x'.repeat(1001));
  });

  it('records versions for reproducibility', () => {
    const spec = engine.build(base(), presets);
    expect(spec.engineVersion).toMatch(/^\d+\.\d+\.\d+$/);
    expect(spec.templateVersion).toBe(productOnly.version);
    expect(spec.presetVersions['styles/ugc']).toBe(2);
    expect(spec.presetVersions['safe-areas/tiktok-9-16']).toBe(2);
  });

  it('builds an avatar identity portrait without product, safe area or references', () => {
    const spec = engine.build(
      base({ template: portrait, product: null, avatar: { ...avatar, referenceImageId: null }, aspectRatio: '3:4' }),
      presets,
    );
    expect(spec.positive).toContain('identity portrait of a woman in their late twenties to early thirties of East Asian descent');
    expect(spec.references).toEqual([]);
    expect(spec.layerTrace).not.toContain('safe-area');
    expect(spec.layerTrace).not.toContain('product-consistency');
    expect(spec.negative).toContain('sunglasses');
    expect(spec).toMatchSnapshot();
  });

  it('rejects invalid input with clear errors', () => {
    expect(() => engine.build(base({ template: portrait, product: null }), presets)).toThrow(/avatar attributes/);
    expect(() => engine.build(base({ product: null }), presets)).toThrow(/Choose a product/);
    expect(() => engine.build(base({ text: { mode: 'in-model', content: {} } }), presets)).toThrow(ValidationError);
    expect(() => engine.build(base({ avatar }), presets)).toThrow(/doesn't use an avatar/);
    expect(() => engine.build(base({ overrides: { lighting: 'neon-rave' } }), presets)).toThrow(/Unknown lighting/);
  });
});
