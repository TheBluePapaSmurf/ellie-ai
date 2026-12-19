import { describe, expect, it } from 'vitest';
import { loadSeedModels } from '@ellie/mod-models/server';
import { loadSeedPresets } from '@ellie/mod-prompt-library/server';
import { customTemplateConfig, findTemplate, type TemplateConfig } from '@ellie/mod-templates/contracts';
import type { PromptInput } from '../contracts';
import { CONTENT_RULES_IMAGE } from '../domain/content-rules';
import { PERSON_APPEAL } from '../domain/layers/appeal';
import { PromptEngine } from '../domain/prompt-engine';

const presets = loadSeedPresets();
const FLARE = loadSeedModels().find((m) => m.key === 'openai-gpt-image-2-5-flare')!;
const engine = new PromptEngine();

const ID = '0b7c1f0e-6a55-4f0c-9d2e-3b1c5a7d9e10';
const config = (overrides: Partial<Parameters<typeof customTemplateConfig>[0]> = {}): TemplateConfig =>
  customTemplateConfig({ id: ID, revision: 3, name: 'Gift table', description: '', positivePrompt: '', slides: [], scene: {}, aspectRatio: '9:16', standardNegatives: true, ...overrides });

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
    const template = config({ positivePrompt: '{person} with {product}.' });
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

  it('adds nothing of Ellie’s own to the person: no appeal, no default looks', () => {
    const template = config({ positivePrompt: '{person} with {product}.' });
    const avatar = { name: 'Mia', attributes: { gender: 'gender-female', ageRange: 'age-25-34' }, referenceImageId: 'portrait-1' };
    const spec = engine.build(base({ template, avatar }), presets);
    expect(spec.positive).not.toContain(PERSON_APPEAL);
    expect(spec.negative).not.toContain('unflattering angle');
  });

  it('gives later images of a set no shot ideas of Ellie’s own', () => {
    const linked = config({ scene: { lighting: { allowed: ['natural', 'softbox'], default: null } } });
    const second = engine.build(base({ template: linked, variation: { index: 1, seed: 'job-1' } }), presets);
    expect(second.layerTrace).not.toContain('variation');
  });

  it('builds a carousel slide from the shared prompt and that slide’s own prompt', () => {
    const custom = { positive: 'Warm phone photos in a home gym, {person} in the frame.', negative: '', slide: { index: 1, count: 3, prompt: 'Close-up of {product} on the bench, scoop next to it.' } };
    const template = config({ positivePrompt: '{person} with {product}.' });
    const spec = engine.build(base({ template, custom }), presets);
    expect(spec.positive).toContain('Warm phone photos in a home gym');
    expect(spec.positive).toContain('Slide 2 of 3 of a carousel: Close-up of the Chocolaterie Mila Bonbons 12 stuks on the bench');
    expect(spec.positive).not.toContain('The product in this image is');
    // A slide without a product placeholder still knows the product, but isn't told to show it.
    const noProduct = engine.build(base({ custom: { positive: '', negative: '', slide: { index: 0, count: 3, prompt: 'Someone looks tired at 6 am in the gym.' } } }), presets);
    expect(noProduct.positive).toContain('Slide 1 of 3 of a carousel: Someone looks tired at 6 am in the gym.');
    expect(noProduct.positive).toContain('The product of this carousel is the Chocolaterie Mila Bonbons 12 stuks; show it where this slide asks for it.');
  });

  it('keeps slide 1’s person on later slides without describing them again', () => {
    const template = config({ positivePrompt: '{person} with {product}.' });
    const slideOne = { name: 'slide 1', attributes: {}, referenceImageId: 'carousel-slide-1' };
    const custom = { positive: '', negative: '', slide: { index: 2, count: 3, prompt: 'The same person laughs, {product} in hand.' } };
    const spec = engine.build(base({ template, avatar: slideOne, custom }), presets);
    expect(spec.references.map((r) => r.imageId)).toContain('carousel-slide-1');
    expect(spec.positive).toContain('same individual as in the identity reference');
    expect(spec.positive).not.toContain('The person in the image is');
    expect(spec.positive).not.toContain('friendly, natural-looking adult');
  });

  it('still sets on-image text and the Studio brief', () => {
    const spec = engine.build(base({ text: { mode: 'in-model', content: { headline: 'Voor wie je lief is' } }, brief: 'Make it feel like Christmas morning.' }), presets);
    expect(spec.positive).toContain('"Voor wie je lief is"');
    expect(spec.positive).toContain('Make it feel like Christmas morning.');
  });

  describe('Daily Drops: prompt only (user decision 2026-12-19)', () => {
    const only = (custom: Partial<NonNullable<PromptInput['custom']>> = {}, overrides: Partial<PromptInput> = {}) =>
      engine.build(base({ custom: { ...base().custom!, promptOnly: true, ...custom }, ...overrides }), presets);

    it('sends the user’s prompt, the product photos and the content rules, nothing else', () => {
      const linked = config({ scene: { styles: { allowed: ['ugc'], default: 'ugc' } } });
      const spec = only({}, { template: linked, product: { ...BONBONS, look: 'A matte black box.' } });
      expect(spec.positive).toBe(
        'A candid phone photo of the Chocolaterie Mila Bonbons 12 stuks on a wooden table, soft window light.\n\n' +
          'Reference images: images 1–2 show the product (reproduce it exactly).\n\n' +
          `${CONTENT_RULES_IMAGE}\n\nAvoid: ${spec.negative}.`,
      );
      // No written look: the photos carry the product.
      expect(spec.references.map((r) => r.imageId)).toEqual(['img-1', 'img-2']);
      expect(spec.scene).toEqual({});
      expect(spec.presetVersions).toEqual({});
      expect(spec.layerTrace).toEqual(['custom-template', 'content-rules', 'format:openai']);
      // Only the user's negatives and the content rules: no 'general', 'no-text' or fidelity terms.
      expect(spec.negative.startsWith('cartoon, plastic look, extra products, ')).toBe(true);
      for (const term of ['blurry', 'overlaid text', 'changed product design']) expect(spec.negative).not.toContain(term);
    });

    it('adds no product line, description, slide header, safe area, text or brief', () => {
      const spec = only(
        { positive: 'A cosy gift scene.', safeArea: true, slide: { index: 1, count: 3, prompt: 'Close-up on the bench.' } },
        { text: { mode: 'in-model', content: { headline: 'Voor wie je lief is' } }, brief: 'Make it Christmas.' },
      );
      expect(spec.positive.split('\n\n')[0]).toBe('A cosy gift scene. Close-up on the bench.');
      for (const line of ['The product', 'About the product', 'Slide 2 of 3', 'Voor wie je lief is', 'Christmas', 'Compose with']) expect(spec.positive).not.toContain(line);
    });

    it('keeps the identity photo for a person, without words of Ellie’s', () => {
      const template = config({ positivePrompt: '{person} with {product}.' });
      const slideOne = { name: 'slide 1', attributes: {}, referenceImageId: 'carousel-slide-1' };
      const spec = only({ positive: '', slide: { index: 2, count: 3, prompt: 'The same person laughs, {product} in hand.' } }, { template, avatar: slideOne });
      expect(spec.references.map((r) => r.role)).toEqual(['PRODUCT_REFERENCE', 'PRODUCT_REFERENCE', 'AVATAR_IDENTITY_REFERENCE']);
      expect(spec.positive).not.toContain('same individual');
      expect(spec.positive).not.toContain('Hands look natural');
    });
  });

  it('is only for single product images', () => {
    expect(() => engine.build(base({ template: findTemplate('avatar-portrait')!, product: null, avatar: { name: 'Mia', attributes: {}, referenceImageId: null } }), presets)).toThrow('Your own template makes single product images');
  });
});
