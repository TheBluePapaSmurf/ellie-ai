import { describe, expect, it } from 'vitest';
import {
  SaveCustomTemplateInput,
  TemplateConfig,
  customTemplateConfig,
  customTemplateId,
  customTemplateProblem,
  customTemplateRowId,
  customTemplateRules,
  type CustomTemplateRequest,
} from '../contracts';

const ID = '0b7c1f0e-6a55-4f0c-9d2e-3b1c5a7d9e10';
const PRODUCT_A = '11111111-1111-4111-8111-111111111111';
const PRODUCT_B = '22222222-2222-4222-8222-222222222222';

const input = (overrides: Record<string, unknown> = {}) => ({
  name: 'Gift table',
  positivePrompt: 'A candid phone photo of {product} on a wooden table.',
  person: false,
  scene: { styles: { allowed: ['ugc', 'realistic'], default: 'ugc' }, lighting: { allowed: ['natural'], default: null } },
  text: { modes: ['none', 'in-model'], headline: true, cta: false, offer: false },
  productIds: null,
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

  it('refuse a default that isn’t linked, poses without a person, and an empty product list', () => {
    const messages = (value: unknown) => SaveCustomTemplateInput.safeParse(value).error?.issues.map((i) => i.message) ?? [];
    expect(messages(input({ scene: { styles: { allowed: ['ugc'], default: 'realistic' } } }))).toEqual(['The default must be one of the linked options']);
    expect(messages(input({ scene: { poses: { allowed: ['sitting'], default: null } } }))).toEqual(['Poses need a template with a person']);
    expect(messages(input({ person: true, scene: { poses: { allowed: ['sitting'], default: null } } }))).toEqual([]);
    expect(messages(input({ productIds: [] }))).toEqual(['Choose at least one product, or allow every product']);
    expect(messages(input({ text: { modes: [], headline: false, cta: false, offer: false } }))).toEqual(['Allow at least one text option']);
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
    expect(customTemplateConfig({ ...template, person: true, standardNegatives: false })).toMatchObject({ subject: 'person-with-product', acceptsAvatar: true, negativePresets: [] });
  });

  describe('rules', () => {
    const rules = customTemplateRules(SaveCustomTemplateInput.parse(input({ productIds: [PRODUCT_A] })));
    const request = (overrides: Partial<CustomTemplateRequest> = {}): CustomTemplateRequest => ({
      textMode: 'none',
      headline: false,
      cta: false,
      offer: false,
      overrides: {},
      productIds: [PRODUCT_A],
      ...overrides,
    });

    it('allow what the template links', () => {
      expect(customTemplateProblem(rules, request())).toBeNull();
      expect(customTemplateProblem(rules, request({ textMode: 'in-model', headline: true, overrides: { styles: 'realistic', lighting: 'natural' } }))).toBeNull();
    });

    it('refuse texts the template doesn’t use', () => {
      expect(customTemplateProblem(rules, request({ textMode: 'overlay' }))).toBe('This template doesn’t allow this text option');
      expect(customTemplateProblem(rules, request({ textMode: 'in-model', cta: true }))).toBe('This template doesn’t use a call to action');
      expect(customTemplateProblem(rules, request({ textMode: 'in-model', offer: true }))).toBe('This template doesn’t show a price or deal');
    });

    it('refuse scene options that aren’t linked', () => {
      expect(customTemplateProblem(rules, request({ overrides: { styles: 'anime' } }))).toBe('This template doesn’t allow that styles option');
      expect(customTemplateProblem(rules, request({ overrides: { camera: 'close-up' } }))).toBe('This template doesn’t allow that camera option');
    });

    it('refuse products the template isn’t meant for', () => {
      expect(customTemplateProblem(rules, request({ productIds: [PRODUCT_B] }))).toBe('This template isn’t meant for this product');
      expect(customTemplateProblem(rules, request({ productIds: [PRODUCT_A, PRODUCT_B] }))).toBe('This template isn’t meant for every chosen product');
      expect(customTemplateProblem({ ...rules, productIds: null }, request({ productIds: [PRODUCT_B] }))).toBeNull();
    });
  });
});
