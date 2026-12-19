import { describe, expect, it } from 'vitest';
import { loadSeedModels } from '@ellie/mod-models/server';
import { loadSeedPresets } from '@ellie/mod-prompt-library/server';
import { customTemplateConfig, findTemplate, type TemplateConfig } from '@ellie/mod-templates/contracts';
import type { PromptInput } from '../contracts';
import { CONTENT_RULES_IMAGE } from '../domain/content-rules';
import { PromptEngine } from '../domain/prompt-engine';

const presets = loadSeedPresets();
const FLARE = loadSeedModels().find((m) => m.key === 'openai-gpt-image-2-5-flare')!;
const engine = new PromptEngine();

const ID = '0b7c1f0e-6a55-4f0c-9d2e-3b1c5a7d9e10';
const config = (overrides: Partial<Parameters<typeof customTemplateConfig>[0]> = {}): TemplateConfig =>
  customTemplateConfig({ id: ID, revision: 3, name: 'Gift table', description: '', person: false, scene: {}, aspectRatio: '9:16', standardNegatives: true, ...overrides });

const BONBONS = {
  name: 'Bonbons 12 stuks',
  brand: 'Chocolaterie Mila',
  description: 'Matte black box with gold foil lettering and twelve hand-painted bonbons.',
  referenceImageIds: ['img-1', 'img-2'],
};
const BOUQUET = { name: 'Gehaakt boeket', brand: 'Studio Lot', description: null, referenceImageIds: ['img-9'] };

const base = (overrides: Partial<PromptInput> = {}): PromptInput => ({
  template: config(),
  model: FLARE,
  product: BONBONS,
  aspectRatio: '9:16',
  quality: 'standard',
  text: { mode: 'none' },
  custom: { positive: 'A candid phone photo of {product} on a wooden table, soft window light.', negative: 'cartoon, plastic look\nextra products' },
  ...overrides,
});

describe('custom templates (the user’s own master prompt)', () => {
  it('builds the whole prompt around the user’s text', () => {
    expect(engine.build(base(), presets)).toMatchSnapshot();
  });

  it('fills the placeholders per product, so one prompt works for every product', () => {
    const bonbons = engine.build(base(), presets);
    const bouquet = engine.build(base({ product: BOUQUET }), presets);
    expect(bonbons.positive).toContain('A candid phone photo of the Chocolaterie Mila Bonbons 12 stuks on a wooden table');
    expect(bouquet.positive).toContain('A candid phone photo of the Studio Lot Gehaakt boeket on a wooden table');
    expect(bonbons.positive).not.toContain('{product}');
    // What the prompt doesn't place itself is still told to the model.
    expect(bonbons.positive).toContain('About the product: Matte black box');
    expect(bouquet.positive).not.toContain('About the product');
  });

  it('names the product when the prompt has no placeholder for it', () => {
    const spec = engine.build(base({ custom: { positive: 'A cosy gift scene on a wooden table.', negative: '' } }), presets);
    expect(spec.positive).toContain('A cosy gift scene on a wooden table. The product in this image is the Chocolaterie Mila Bonbons 12 stuks.');
  });

  it('fills every placeholder, whatever the casing, and leaves other braces alone', () => {
    const spec = engine.build(base({ custom: { positive: '{ Name } by {BRAND}: {description} Keep {this} as written.', negative: '' } }), presets);
    expect(spec.positive).toContain('Bonbons 12 stuks by Chocolaterie Mila: Matte black box with gold foil lettering and twelve hand-painted bonbons. Keep {this} as written.');
    expect(spec.positive).not.toContain('About the product');
    expect(spec.positive).not.toContain('The product in this image is');
  });

  it('replaces Ellie’s own subject and art direction, but keeps product fidelity and the content rules', () => {
    const spec = engine.build(base(), presets);
    expect(spec.positive).not.toContain('A commercial product photo for a TikTok Shop listing');
    expect(spec.positive).not.toContain('Choose a real, specific setting');
    expect(spec.autoScene).toBeUndefined();
    expect(spec.positive).toContain('The product must match the product reference photos exactly');
    expect(spec.positive).toContain(CONTENT_RULES_IMAGE);
    expect(spec.references.map((r) => r.role)).toEqual(['PRODUCT_REFERENCE', 'PRODUCT_REFERENCE']);
    expect(spec.layerTrace).toContain('custom-template');
    expect(spec.layerTrace).not.toContain('subject');
    expect([spec.templateId, spec.templateVersion]).toEqual([`custom-${ID}`, '3.0.0']);
  });

  it('adds the user’s negatives (commas or lines) to the things to avoid', () => {
    const spec = engine.build(base(), presets);
    for (const term of ['cartoon', 'plastic look', 'extra products', 'blurry']) expect(spec.negative).toContain(term);
    // Without Ellie's standard negatives only the user's own (and the fixed rules) remain.
    const own = engine.build(base({ template: config({ standardNegatives: false }) }), presets);
    expect(own.negative).toContain('cartoon');
    expect(own.negative).not.toContain('blurry');
    expect(own.negative).not.toContain('people, hands');
  });

  it('uses a linked preset only as the default or when chosen', () => {
    const linked = config({ scene: { styles: { allowed: ['ugc', 'realistic'], default: 'ugc' }, lighting: { allowed: ['natural', 'softbox'], default: null } } });
    const byDefault = engine.build(base({ template: linked }), presets);
    expect(byDefault.scene).toEqual({ styles: 'ugc' });
    const chosen = engine.build(base({ template: linked, overrides: { styles: 'realistic', lighting: 'softbox', camera: 'close-up' } }), presets);
    // Camera isn't linked, so that choice is ignored.
    expect(chosen.scene).toEqual({ styles: 'realistic', lighting: 'softbox' });
  });

  it('leaves the platform zones out when the owner switched them off', () => {
    const on = engine.build(base(), presets);
    const off = engine.build(base({ custom: { ...base().custom!, safeArea: false } }), presets);
    expect(on.layerTrace).toContain('safe-area');
    expect(off.layerTrace).not.toContain('safe-area');
  });

  it('places the avatar where the prompt says {person}, or adds them', () => {
    const template = config({ person: true });
    const avatar = { name: 'Mia', attributes: { gender: 'gender-female', ageRange: 'age-25-34' }, referenceImageId: 'portrait-1' };
    const placed = engine.build(base({ template, avatar, custom: { positive: '{person} unwraps {product} at the table.', negative: '' } }), presets);
    expect(placed.positive).not.toContain('{person}');
    expect(placed.positive).not.toContain('The person in the image is');
    expect(placed.references.map((r) => r.role)).toContain('AVATAR_IDENTITY_REFERENCE');
    // The prompt decides what the person does: no "holding the product" from Ellie.
    expect(placed.positive).not.toContain('holding the product with a realistic grip');
    const added = engine.build(base({ template, avatar }), presets);
    expect(added.positive).toContain('The person in the image is');
    const nobody = engine.build(base({ template, custom: { positive: '{person} unwraps {product}.', negative: '' } }), presets);
    expect(nobody.positive).toContain('a friendly, natural-looking adult unwraps the Chocolaterie Mila Bonbons 12 stuks.');
  });

  it('still sets on-image text and the Studio brief', () => {
    const spec = engine.build(base({ text: { mode: 'in-model', content: { headline: 'Voor wie je lief is' } }, brief: 'Make it feel like Christmas morning.' }), presets);
    expect(spec.positive).toContain('"Voor wie je lief is"');
    expect(spec.positive).toContain('Make it feel like Christmas morning.');
  });

  it('is only for single product images', () => {
    expect(() => engine.build(base({ template: findTemplate('avatar-portrait')!, product: null, avatar: { name: 'Mia', attributes: {}, referenceImageId: null } }), presets)).toThrow('Your own template makes single product images');
  });
});
