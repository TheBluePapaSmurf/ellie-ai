import { describe, expect, it } from 'vitest';
import type { ModelSpec } from '@ellie/mod-models/contracts';
import { loadSeedModels } from '@ellie/mod-models/server';
import { loadSeedPresets } from '@ellie/mod-prompt-library/server';
import { findTemplate } from '@ellie/mod-templates/contracts';
import { TextSettings, formatOffer, formatPrice, type Offer, type PromptInput } from '../contracts';
import { CarouselPlannerV1, sampleCarouselPlan } from '../domain/carousel-planner';
import { PromptEngine } from '../domain/prompt-engine';

const presets = loadSeedPresets();
const model = loadSeedModels().find((m) => m.key === 'openai-gpt-image-2')! as ModelSpec;
const engine = new PromptEngine();
const product = { name: 'Glow Serum', brand: 'Lumi', description: null, priceCents: 2000, referenceImageIds: ['img'] };
const build = (input: Partial<PromptInput>) =>
  engine.build({ template: findTemplate('product-only')!, model, product, aspectRatio: '9:16', quality: 'standard', text: { mode: 'none' }, ...input }, presets);

describe('price formatting', () => {
  it('writes prices the way social ads do', () => {
    expect(formatPrice(2000, 'nl')).toBe('€20');
    expect(formatPrice(1995, 'nl')).toBe('€19,95');
    expect(formatPrice(1995, 'en')).toBe('€19.95');
    expect(formatPrice(129900, 'nl')).toBe('€1.299');
  });

  it('resolves every offer against the standard price', () => {
    expect(formatOffer({ kind: 'price' }, 2000, 'nl')).toEqual({ ok: true, text: { price: '€20' } });
    expect(formatOffer({ kind: 'price' }, null, 'nl')).toEqual({ ok: false, reason: 'needs-price' });
    expect(formatOffer({ kind: 'sale', salePriceCents: 1495 }, 2000, 'nl')).toEqual({ ok: true, text: { price: '€14,95', wasPrice: '€20' } });
    expect(formatOffer({ kind: 'sale', salePriceCents: 1495 }, null, 'nl')).toEqual({ ok: true, text: { price: '€14,95' } });
    expect(formatOffer({ kind: 'sale', salePriceCents: 2500 }, 2000, 'nl')).toEqual({ ok: false, reason: 'sale-not-lower' });
    expect(formatOffer({ kind: 'percent', percent: 25 }, 2000, 'nl')).toEqual({ ok: true, text: { deal: '-25%', price: '€15', wasPrice: '€20' } });
    expect(formatOffer({ kind: 'percent', percent: 25 }, null, 'nl')).toEqual({ ok: true, text: { deal: '-25%' } });
    expect(formatOffer({ kind: 'bundle', buy: 1, free: 1 }, 2000, 'nl')).toEqual({ ok: true, text: { deal: '1+1 GRATIS', price: '€20' } });
    expect(formatOffer({ kind: 'bundle', buy: 2, free: 1 }, null, 'en')).toEqual({ ok: true, text: { deal: 'BUY 2 GET 1 FREE' } });
  });

  it('needs text on the image to show an offer', () => {
    expect(TextSettings.safeParse({ mode: 'none', offer: { kind: 'price' } }).success).toBe(false);
    expect(TextSettings.safeParse({ mode: 'in-model', offer: { kind: 'price' } }).success).toBe(true);
  });
});

describe('offers in prompts', () => {
  it('paints the sale price with the old price crossed out (in-model)', () => {
    const spec = build({ text: { mode: 'in-model', offer: { kind: 'sale', salePriceCents: 1495 }, language: 'nl' } });
    expect(spec.positive).toContain('"€14,95"');
    expect(spec.positive).toMatch(/"€20" as the old price: .*crossed out/);
  });

  it('paints a bundle deal badge', () => {
    const spec = build({ text: { mode: 'in-model', content: { headline: 'Glow in 7 days' }, offer: { kind: 'bundle', buy: 1, free: 1 } } });
    expect(spec.positive).toMatch(/"1\+1 GRATIS" as a bold, eye-catching deal badge/);
    expect(spec.positive).toContain('"Glow in 7 days"');
  });

  it('hands the resolved texts to the overlay', () => {
    const spec = build({ text: { mode: 'overlay', offer: { kind: 'percent', percent: 25 } } });
    expect(spec.overlayText).toEqual({ deal: '-25%', price: '€15', wasPrice: '€20' });
    expect(spec.positive).not.toContain('€15');
  });

  it('refuses a price offer for a product without a standard price', () => {
    expect(() => build({ product: { ...product, priceCents: null }, text: { mode: 'in-model', offer: { kind: 'price' } } })).toThrow(/standard price/);
  });
});

describe('offers in carousels', () => {
  const plan = sampleCarouselPlan({ product, language: 'nl' });
  const slide = (role: 'problem' | 'solution' | 'conversion', offer?: Offer) =>
    build({ template: findTemplate('product-carousel')!, aspectRatio: '3:4', slide: { role, plan, ...(offer ? { offer } : {}) } });

  it('shows the offer on the last slide only, above the buy button', () => {
    const last = slide('conversion', { kind: 'percent', percent: 50 });
    expect(last.positive).toMatch(/deal badge reading "-50%"/);
    expect(last.positive).toMatch(/old price "€20" small and crossed out .* new price "€10"/);
    expect(slide('problem', { kind: 'percent', percent: 50 }).positive).not.toContain('-50%');
    expect(slide('solution', { kind: 'percent', percent: 50 }).positive).not.toContain('€10');
  });

  it('writes the deal in the carousel language and leaves slides without an offer unchanged', () => {
    const english = build({
      template: findTemplate('product-carousel')!,
      aspectRatio: '3:4',
      slide: { role: 'conversion', plan: { ...plan, language: 'en' }, offer: { kind: 'bundle', buy: 1, free: 3 } },
    });
    expect(english.positive).toContain('"BUY 1 GET 3 FREE"');
    expect(slide('conversion').positive).not.toMatch(/price block|deal badge/);
  });

  it('refuses a sale price that is not lower than the standard price', () => {
    expect(() => slide('conversion', { kind: 'sale', salePriceCents: 4000 })).toThrow(/lower than the standard price/);
  });

  it('tells the planner about the deal without letting it write the numbers', () => {
    const request = new CarouselPlannerV1().request({ product, language: 'nl', offer: { deal: '1+3 GRATIS', price: '€40' } });
    expect(request.prompt).toContain('deal "1+3 GRATIS"');
    expect(request.prompt).toMatch(/do not put prices, percentages or the deal itself in any copy/);
    expect(new CarouselPlannerV1().request({ product, language: 'nl' }).prompt).not.toContain('price offer');
  });
});
