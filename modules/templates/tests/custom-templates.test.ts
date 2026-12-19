import { describe, expect, it } from 'vitest';
import {
  SaveCustomTemplateInput,
  TemplateConfig,
  customTemplateConfig,
  customTemplateId,
  customTemplateProblem,
  customTemplateRowId,
  customTemplateRules,
  fillCaption,
  normaliseHashtag,
  splitHashtags,
  usesPerson,
  type CustomTemplateRequest,
} from '../contracts';

const ID = '0b7c1f0e-6a55-4f0c-9d2e-3b1c5a7d9e10';
const PRODUCT_A = '11111111-1111-4111-8111-111111111111';
const PRODUCT_B = '22222222-2222-4222-8222-222222222222';

const input = (overrides: Record<string, unknown> = {}) => ({
  name: 'Gift table',
  positivePrompt: 'A candid phone photo of {product} on a wooden table.',
  scene: { styles: { allowed: ['ugc', 'realistic'], default: 'ugc' }, lighting: { allowed: ['natural'], default: null } },
  productIds: [PRODUCT_A],
  aspectRatio: '3:4',
  standardNegatives: true,
  safeArea: true,
  ...overrides,
});

describe('custom templates', () => {
  it('have a template id that jobs and media can carry', () => {
    expect(customTemplateId(ID)).toBe(`custom-${ID}`);
    expect(customTemplateRowId(`custom-${ID}`)).toBe(ID);
    for (const other of ['product-only', 'custom-', 'custom-not-a-uuid']) expect(customTemplateRowId(other)).toBeNull();
  });

  it('accept a master prompt with its links and fill in the optional parts', () => {
    const parsed = SaveCustomTemplateInput.parse(input());
    expect([parsed.description, parsed.negativePrompt]).toEqual(['', '']);
  });

  it('refuse a default that isn’t linked and a template without products', () => {
    const messages = (value: unknown) => SaveCustomTemplateInput.safeParse(value).error?.issues.map((i) => i.message) ?? [];
    expect(messages(input({ scene: { styles: { allowed: ['ugc'], default: 'realistic' } } }))).toEqual(['The default must be one of the linked options']);
    expect(messages(input({ scene: { poses: { allowed: ['sitting'], default: null } } }))).toEqual([]);
    expect(messages(input({ productIds: [] }))).toEqual(['Choose the products this template is for']);
    expect(messages(input({ productIds: null }))).not.toEqual([]);
    expect(messages(input({ positivePrompt: 'too short' }))).toEqual(['Write the prompt (at least a sentence)']);
  });

  it('become a declarative template config for the Prompt Engine', () => {
    const template = { id: ID, revision: 4, ...SaveCustomTemplateInput.parse(input({ description: 'Warm gift scene' })) };
    const config = customTemplateConfig(template);
    expect(TemplateConfig.parse(config)).toEqual(config);
    expect(config).toMatchObject({
      id: `custom-${ID}`,
      version: '4.0.0',
      subject: 'product-only',
      acceptsAvatar: false,
      defaults: { styles: 'ugc' },
      overridable: ['styles', 'lighting'],
      negativePresets: ['general'],
      recommendedAspectRatio: '3:4',
      listed: true,
    });
    // A person (and an avatar) only when the prompt places one with {person}; otherwise the prompt or the model decides.
    expect(customTemplateConfig({ ...template, positivePrompt: '{person} holds {product} in a gym.', standardNegatives: false })).toMatchObject({
      subject: 'person-with-product',
      acceptsAvatar: true,
      negativePresets: [],
    });
    expect(usesPerson({ positivePrompt: '', slides: [{ prompt: 'Slide with { Person } smiling.' }] })).toBe(true);
    expect(usesPerson({ positivePrompt: 'A woman holds {product}.', slides: [] })).toBe(false);
  });

  describe('rules', () => {
    const rules = customTemplateRules(SaveCustomTemplateInput.parse(input({ productIds: [PRODUCT_A] })));
    const request = (overrides: Partial<CustomTemplateRequest> = {}): CustomTemplateRequest => ({
      text: false,
      overrides: {},
      productIds: [PRODUCT_A],
      ...overrides,
    });

    it('allow what the template links', () => {
      expect(customTemplateProblem(rules, request())).toBeNull();
      expect(customTemplateProblem(rules, request({ overrides: { styles: 'realistic', lighting: 'natural' } }))).toBeNull();
    });

    it('refuse Ellie’s on-image text: the prompt carries its own words', () => {
      expect(customTemplateProblem(rules, request({ text: true }))).toBe('Write the text on the image into the template’s prompt');
    });

    it('refuse scene options that aren’t linked', () => {
      expect(customTemplateProblem(rules, request({ overrides: { styles: 'anime' } }))).toBe('This template doesn’t allow that styles option');
      expect(customTemplateProblem(rules, request({ overrides: { camera: 'close-up' } }))).toBe('This template doesn’t allow that camera option');
    });

    it('refuse products the template isn’t meant for', () => {
      expect(customTemplateProblem(rules, request({ productIds: [PRODUCT_B] }))).toBe('This template isn’t meant for this product');
      expect(customTemplateProblem(rules, request({ productIds: [PRODUCT_A, PRODUCT_B] }))).toBe('This template isn’t meant for every chosen product');
      // An old template saved with "every product" keeps working until it's saved again.
      expect(customTemplateProblem({ ...rules, productIds: null }, request({ productIds: [PRODUCT_B] }))).toBeNull();
      expect(customTemplateRules({ ...SaveCustomTemplateInput.parse(input()), productIds: [] }).productIds).toBeNull();
    });
  });
  describe('formats and post text', () => {
    const messages = (value: unknown) => SaveCustomTemplateInput.safeParse(value).error?.issues.map((i) => i.message) ?? [];
    const carousel = (overrides: Record<string, unknown> = {}) =>
      input({ format: 'carousel', positivePrompt: '', slides: [{ prompt: 'A tired face at 6 am.' }, { prompt: 'Close-up of {product} with a scoop.' }], ...overrides });

    it('default to one image with Ellie writing the post text', () => {
      const parsed = SaveCustomTemplateInput.parse(input());
      expect(parsed.format).toBe('image');
      expect(parsed.slides).toEqual([]);
      expect(parsed.copy).toEqual({ mode: 'product', caption: '', hashtags: [] });
    });

    it('take a carousel of slide prompts without a shared prompt, and count its slides', () => {
      const parsed = SaveCustomTemplateInput.parse(carousel());
      expect(customTemplateRules(parsed)).toMatchObject({ format: 'carousel', slides: 2 });
      expect(customTemplateRules(SaveCustomTemplateInput.parse(input()))).toMatchObject({ format: 'image', slides: 1 });
    });

    it('refuse a carousel with one slide, and slides on an image', () => {
      expect(messages(carousel({ slides: [{ prompt: 'Only one slide here.' }] }))).toContain('A carousel has at least 2 slides');
      expect(messages(input({ slides: [{ prompt: 'A slide on an image template.' }] }))).toContain('Only a carousel has slides');
    });

    it('normalise hashtags and need a description for fixed text', () => {
      expect(normaliseHashtag('  Pre Workout! ')).toBe('#preworkout');
      const parsed = SaveCustomTemplateInput.parse(input({ copy: { mode: 'product', caption: '', hashtags: ['gym', '#Gym', 'pre-workout'] } }));
      expect(parsed.copy.hashtags).toEqual(['#gym', '#preworkout']);
      expect(messages(input({ copy: { mode: 'fixed', caption: '', hashtags: [] } }))).toEqual(['Write the description']);
    });

    it('split pasted hashtags and allow 40 letters each', () => {
      expect(splitHashtags('#Sleutelhanger #cadeau, tas')).toEqual(['#sleutelhanger', '#cadeau', '#tas']);
      const forty = 'a'.repeat(40);
      expect(SaveCustomTemplateInput.parse(input({ copy: { mode: 'product', caption: '', hashtags: ['#sleutelhanger #cadeau', forty] } })).copy.hashtags).toEqual([
        '#sleutelhanger',
        '#cadeau',
        `#${forty}`,
      ]);
      expect(messages(input({ copy: { mode: 'product', caption: '', hashtags: [`${forty}b`] } }))).toEqual(['A hashtag can have at most 40 letters']);
      expect(messages(input({ copy: { mode: 'product', caption: '', hashtags: ['a b c d e f'] } }))).toEqual(['At most 5 hashtags']);
    });

    it('fill the product into a fixed description', () => {
      expect(fillCaption('My morning ritual: {product} by {brand} 💪', { name: 'Pre-workout', brand: 'Vital' })).toBe('My morning ritual: Vital Pre-workout by Vital 💪');
    });
  });
});
