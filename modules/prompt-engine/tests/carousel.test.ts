import { describe, expect, it } from 'vitest';
import type { ModelSpec } from '@ellie/mod-models/contracts';
import { loadSeedModels } from '@ellie/mod-models/server';
import { loadSeedPresets } from '@ellie/mod-prompt-library/server';
import { findTemplate } from '@ellie/mod-templates/contracts';
import { CART_CTA, CAROUSEL_ROLES, CarouselPlan, type PromptInput } from '../contracts';
import { CarouselPlannerV1, CarouselPlannerV2, sampleCarouselPlan } from '../domain/carousel-planner';
import { COPY_PRINCIPLES } from '../domain/copy-principles';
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

  it('names the exact texts of each slide and keeps the close-up free of text', () => {
    const solution = engine.build(slide('solution'), presets).positive;
    expect(solution).toContain('The inset is a photo only: no text');
    expect(solution).toContain(`These 3 texts are the ONLY words on the slide, each shown once: "${plan.solution.headline}"`);
    expect(solution).toContain('text printed on the product itself stays exactly as it is');
    const conversion = engine.build(slide('conversion'), presets).positive;
    expect(conversion).toContain(`These ${plan.conversion.benefits.length + 3} texts are the ONLY words`);
  });

  it('asks for crisp text without glow or smudges', () => {
    const spec = engine.build(slide('conversion'), presets);
    expect(spec.positive).toContain('Render all text and graphics crisply');
    expect(spec.negative).toContain('glowing text, text halo');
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

  it('overlay mode: a text-free photo with calm space, and the copy for the editor in the spec', () => {
    const overlay = (role: (typeof CAROUSEL_ROLES)[number], offer?: NonNullable<PromptInput['slide']>['offer']) =>
      engine.build(slide(role, { slide: { role, plan, textMode: 'overlay', ...(offer ? { offer } : {}) } }), presets);
    for (const role of CAROUSEL_ROLES) expect(overlay(role)).toMatchSnapshot(`overlay ${role}`);

    const problem = overlay('problem');
    expect(problem.positive).toContain('NO text, letters, numbers');
    expect(problem.positive).not.toContain(plan.problem.headline);
    expect(problem.positive).not.toContain('Render all text and graphics crisply');
    expect(problem.negative).toContain('captions');
    expect(problem.slideOverlay).toMatchObject({ role: 'problem', headline: plan.problem.headline, captions: plan.problem.captions });

    const solution = overlay('solution');
    expect(solution.positive).toContain(`inset in the lower-left corner that shows: ${plan.solution.detail.replace(/[.\s]+$/, '')}, as a photo only`);
    expect(solution.positive).not.toContain('room for text');
    expect(solution.slideOverlay).toMatchObject({ role: 'solution', headline: plan.solution.headline, lines: plan.solution.lines });

    const conversion = overlay('conversion', { price: { kind: 'percent', percent: 20 }, freeShipping: true });
    expect(conversion.positive).not.toContain(CART_CTA[plan.language]);
    expect(conversion.slideOverlay).toMatchObject({ role: 'conversion', title: plan.conversion.title, cta: CART_CTA[plan.language], offer: { deal: '-20%' } });
    expect((conversion.slideOverlay as { offer: { shipping?: string } }).offer.shipping).toBeTruthy();
    // In-model slides carry no editor copy.
    expect(engine.build(slide('conversion'), presets).slideOverlay).toBeUndefined();
  });

  it('overlay mode keeps the focus inside the safe area, in the job’s own shape', () => {
    const spec = engine.build(slide('problem', { slide: { role: 'problem', plan, textMode: 'overlay' } }), presets);
    expect(spec.positive).toContain('stays inside the central safe area');
    expect(spec.layerTrace).toContain('safe-area');
    expect(spec.params.aspectRatio).toBe('3:4');
    expect(engine.build(slide('conversion', { slide: { role: 'conversion', plan, textMode: 'overlay' } }), presets).positive).toContain('right half of the frame');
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

describe('carousel planner v2', () => {
  const v2 = new CarouselPlannerV2();

  it('writes from the copy principles and reasons through a hidden strategy first', () => {
    const request = v2.request({ product, language: 'nl', direction: 'Black Friday', avatar: null });
    expect(request.system).toContain(COPY_PRINCIPLES[0]);
    expect(request.system).toContain('in Dutch');
    expect(request.system).toContain('never a bare label');
    expect(request.prompt).toContain('Extra direction from the seller: Black Friday');
    const schema = request.responseSchema as { properties: Record<string, unknown>; required: string[] };
    expect(Object.keys(schema.properties)[0]).toBe('strategy');
    expect(schema.required).toContain('strategy');
    expect(JSON.stringify(schema)).not.toContain('"language"');
  });

  it('adds review notes to the prompt for a rewrite', () => {
    expect(v2.request({ product, language: 'nl' }).prompt).not.toContain('previous answer');
    const rewrite = v2.request({ product, language: 'nl' }, ['The slide 1 headline is a label.']);
    expect(rewrite.prompt).toContain('previous answer had these problems');
    expect(rewrite.prompt).toContain('- The slide 1 headline is a label.');
  });

  it('drops the strategy when parsing, and reviews the copy', () => {
    const output = { strategy: { buyer: 'b', moment: 'm', openQuestion: 'q', doubt: 'd', details: ['fleece'] }, ...sampleCarouselPlan({ product, language: 'nl' }), language: undefined };
    const parsed = v2.parse(output, 'nl');
    expect(parsed).not.toHaveProperty('strategy');
    expect(v2.review(parsed, { product, language: 'nl' }).length).toBeGreaterThan(0);
    expect(planner.review()).toEqual([]);
  });

  it('never asks for urgency around a deal: nobody knows when it ends', () => {
    const offer = { price: '€23,99', wasPrice: '€29,99', deal: '-20%' };
    const request = v2.request({ product, language: 'nl', offer });
    expect(request.system).toContain('Never invent urgency or scarcity');
    expect(request.prompt).toContain('never with a time limit or scarcity');
    expect(request.prompt).not.toContain('Only while the deal lasts');
    // V1 keeps its old wording as the A/B baseline.
    expect(planner.request({ product, language: 'nl', offer }).prompt).toContain('Only while the deal lasts');
  });

  it('leaves the V1 prompt unchanged (A/B baseline)', () => {
    expect(planner.request({ product, language: 'nl' }).system).not.toContain(COPY_PRINCIPLES[0]);
  });
});
