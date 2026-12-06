import { describe, expect, it } from 'vitest';
import type { ModelSpec } from '@ellie/mod-models/contracts';
import { loadSeedModels } from '@ellie/mod-models/server';
import { loadSeedPresets } from '@ellie/mod-prompt-library/server';
import { findTemplate } from '@ellie/mod-templates/contracts';
import { CART_CTA, CAROUSEL_ROLES, CarouselPlan, type PromptInput } from '../contracts';
import { CarouselPlannerV1, sampleCarouselPlan } from '../domain/carousel-planner';
import { PromptEngine } from '../domain/prompt-engine';

const presets = loadSeedPresets();
const models = loadSeedModels();
const OPENAI = models.find((m) => m.key === 'openai-gpt-image-2')! as ModelSpec;
const GOOGLE = models.find((m) => m.key === 'google-gemini-3-1-flash-image')! as ModelSpec;
const carousel = findTemplate('product-carousel')!;
const engine = new PromptEngine();
const planner = new CarouselPlannerV1();
const product = { name: 'Thermo panty met fleece', brand: 'WarmLegs', description: 'Panty met zachte fleece aan de binnenkant.' };
const plan = CarouselPlan.parse({
  ...sampleCarouselPlan({ product, language: 'nl' }),
  problem: { scene: 'She shivers at a windy bus stop in a skirt and thin tights.', headline: 'Het probleem:', captions: ['Je wilt zó graag een rokje aan…', '…maar je krijgt koude benen.'] },
});

const slide = (role: (typeof CAROUSEL_ROLES)[number], overrides: Partial<PromptInput> = {}): PromptInput => ({
  template: carousel,
  model: OPENAI,
  product: { ...product, referenceImageIds: ['img-front', 'img-detail'] },
  aspectRatio: '3:4',
  quality: 'standard',
  text: { mode: 'none' },
  slide: { role, plan },
  ...overrides,
});

describe('carousel slides', () => {
  for (const m of [OPENAI, GOOGLE]) {
    for (const role of CAROUSEL_ROLES) {
      it(`${role} / ${m.provider}`, () => {
        expect(engine.build(slide(role, { model: m }), presets)).toMatchSnapshot();
      });
    }
  }

  it('keeps the product out of the problem slide and in the others', () => {
    const problem = engine.build(slide('problem'), presets);
    expect(problem.references).toEqual([]);
    expect(problem.positive).toContain('does not appear in this image');
    expect(problem.negative).toContain('product packaging');
    for (const role of ['solution', 'conversion'] as const) {
      expect(engine.build(slide(role), presets).references.map((r) => r.role)).toContain('PRODUCT_REFERENCE');
    }
  });

  it('puts the exact copy on the slides and no stock "no text" negative', () => {
    const problem = engine.build(slide('problem'), presets);
    expect(problem.positive).toContain('"Je wilt zó graag een rokje aan…"');
    expect(problem.negative).not.toContain('added captions or lettering');
    const cta = engine.build(slide('conversion'), presets);
    for (const b of plan.conversion.benefits) expect(cta.positive).toContain(`"${b.label}"`);
    // The button always reads the cart line in the plan's language, whatever the plan says.
    expect(cta.positive).toContain(`"${CART_CTA[plan.language]}" with a shopping-cart icon`);
  });

  it('uses the plan persona, or the saved avatar, and slide 1 as identity reference when chained', () => {
    expect(engine.build(slide('solution'), presets).positive).toContain(plan.persona);
    const slideOne = { name: 'slide 1', attributes: {}, referenceImageId: 'slide-1' };
    const chained = engine.build(slide('solution', { model: GOOGLE, avatar: slideOne }), presets);
    expect(chained.references).toContainEqual({ role: 'AVATAR_IDENTITY_REFERENCE', imageId: 'slide-1' });
    expect(chained.positive).toContain(plan.persona);
    // A model not validated for identity references falls back to the persona text alone.
    const unvalidated = engine.build(slide('solution', { model: OPENAI, avatar: slideOne }), presets);
    expect(unvalidated.references.some((r) => r.role === 'AVATAR_IDENTITY_REFERENCE')).toBe(false);
    expect(unvalidated.positive).toContain(plan.persona);
    const avatar = { name: 'Mia', attributes: { gender: 'gender-female', ageRange: 'age-25-34' }, referenceImageId: 'portrait' };
    expect(engine.build(slide('problem', { avatar }), presets).positive).not.toContain(plan.persona);
  });

  it('requires the carousel template and a plan together', () => {
    expect(() => engine.build(slide('problem', { template: findTemplate('product-only')! }), presets)).toThrow(/carousel/);
    expect(() => engine.build(slide('problem', { slide: undefined }), presets)).toThrow(/carousel/);
  });
});

describe('carousel planner', () => {
  it('asks for the copy in the chosen language and passes the seller direction', () => {
    const request = planner.request({ product, language: 'de', direction: 'Black Friday', avatar: null });
    expect(request.system).toContain('in German');
    expect(request.prompt).toContain('Extra direction from the seller: Black Friday');
    expect(request.responseSchema).toMatchObject({ type: 'object' });
    expect(JSON.stringify(request.responseSchema)).not.toContain('"language"');
  });

  it('repairs near misses (too long, too many) and rejects incomplete plans', () => {
    const output = { ...sampleCarouselPlan({ product, language: 'nl' }), language: undefined } as Record<string, unknown>;
    const long = structuredClone(output) as ReturnType<typeof sampleCarouselPlan>;
    long.problem.headline = 'Een veel te lange kop die echt niet op een telefoon past';
    long.problem.captions = ['een', 'twee', 'drie'];
    const parsed = planner.parse(long, 'nl');
    expect(parsed.problem.headline.length).toBeLessThanOrEqual(40);
    expect(parsed.problem.captions).toHaveLength(2);
    expect(parsed.language).toBe('nl');
    expect(() => planner.parse({ persona: 'x' }, 'nl')).toThrow(/incomplete/);
  });
});
