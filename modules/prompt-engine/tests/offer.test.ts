import { describe, expect, it } from 'vitest';
import type { ModelSpec } from '@ellie/mod-models/contracts';
import { loadSeedModels } from '@ellie/mod-models/server';
import { loadSeedPresets } from '@ellie/mod-prompt-library/server';
import { findTemplate } from '@ellie/mod-templates/contracts';
import { Offer, TextSettings, formatOffer, formatPrice, type OfferPrice, type PromptInput } from '../contracts';
import { CarouselPlannerV1, sampleCarouselPlan } from '../domain/carousel-planner';
import { PromptEngine } from '../domain/prompt-engine';

const presets = loadSeedPresets();
const model = loadSeedModels().find((m) => m.key === 'openai-gpt-image-2')! as ModelSpec;
const engine = new PromptEngine();
const product = { name: 'Glow Serum', brand: 'Lumi', description: null, priceCents: 2000, referenceImageIds: ['img'] };
const NONE = { kind: 'none' } as const;
const STANDARD: Offer = { price: { kind: 'standard' } };
const offer = (price: OfferPrice): Offer => ({ price });
const build = (input: Partial<PromptInput>) =>
  engine.build({ template: findTemplate('product-only')!, model, product, aspectRatio: '9:16', quality: 'standard', text: { mode: 'none' }, ...input }, presets);

describe('price formatting', () => {
  it('writes prices the way social ads do', () => {
    expect(formatPrice(2000, 'nl')).toBe('€20');
    expect(formatPrice(1995, 'nl')).toBe('€19,95');
    expect(formatPrice(1995, 'en')).toBe('€19.95');
    expect(formatPrice(129900, 'nl')).toBe('€1.299');
  });

  it('resolves every price action against the standard price', () => {
    expect(formatOffer(STANDARD, 2000, 'nl')).toEqual({ ok: true, text: { price: '€20' } });
    expect(formatOffer(STANDARD, null, 'nl')).toEqual({ ok: false, reason: 'needs-price' });
    expect(formatOffer(offer({ kind: 'sale', salePriceCents: 1495 }), 2000, 'nl')).toEqual({ ok: true, text: { price: '€14,95', wasPrice: '€20' } });
    expect(formatOffer(offer({ kind: 'sale', salePriceCents: 1495 }), null, 'nl')).toEqual({ ok: true, text: { price: '€14,95' } });
    expect(formatOffer(offer({ kind: 'sale', salePriceCents: 2500 }), 2000, 'nl')).toEqual({ ok: false, reason: 'sale-not-lower' });
    expect(formatOffer(offer({ kind: 'percent', percent: 25 }), 2000, 'nl')).toEqual({ ok: true, text: { deal: '-25%', price: '€15', wasPrice: '€20' } });
    expect(formatOffer(offer({ kind: 'percent', percent: 25 }), null, 'nl')).toEqual({ ok: true, text: { deal: '-25%' } });
  });

  it('adds a bundle deal and free shipping on top of any price action', () => {
    expect(formatOffer({ price: NONE, bundle: { buy: 2, free: 1 } }, null, 'en')).toEqual({ ok: true, text: { bundle: 'BUY 2 GET 1 FREE' } });
    expect(formatOffer({ price: { kind: 'percent', percent: 20 }, bundle: { buy: 1, free: 1 }, freeShipping: true }, 2000, 'nl')).toEqual({
      ok: true,
      text: { deal: '-20%', price: '€16', wasPrice: '€20', bundle: '1+1 GRATIS', shipping: 'GRATIS VERZENDING' },
    });
    expect(formatOffer({ price: { kind: 'sale', salePriceCents: 1495 }, bundle: { buy: 2, free: 1 } }, 1995, 'nl')).toEqual({
      ok: true,
      text: { price: '€14,95', wasPrice: '€19,95', bundle: '2+1 GRATIS' },
    });
    expect(formatOffer({ price: NONE, freeShipping: true }, null, 'de')).toEqual({ ok: true, text: { shipping: 'GRATIS VERSAND' } });
    // A combination still fails when its price action does.
    expect(formatOffer({ price: { kind: 'sale', salePriceCents: 2500 }, bundle: { buy: 1, free: 1 } }, 2000, 'nl')).toEqual({ ok: false, reason: 'sale-not-lower' });
  });

  it('needs at least one thing to show, and text on the image to show it', () => {
    expect(Offer.safeParse({ price: NONE }).success).toBe(false);
    expect(Offer.safeParse({ price: NONE, freeShipping: false }).success).toBe(false);
    expect(Offer.safeParse({ price: NONE, freeShipping: true }).success).toBe(true);
    expect(TextSettings.safeParse({ mode: 'none', offer: STANDARD }).success).toBe(false);
    expect(TextSettings.safeParse({ mode: 'in-model', offer: STANDARD }).success).toBe(true);
  });
});

describe('offers in prompts', () => {
  it('paints the sale price with the old price crossed out (in-model)', () => {
    const spec = build({ text: { mode: 'in-model', offer: offer({ kind: 'sale', salePriceCents: 1495 }), language: 'nl' } });
    expect(spec.positive).toContain('"€14,95"');
    expect(spec.positive).toMatch(/"€20" as the old price: .*crossed out/);
  });

  it('paints a bundle deal badge', () => {
    const spec = build({ text: { mode: 'in-model', content: { headline: 'Glow in 7 days' }, offer: { price: NONE, bundle: { buy: 1, free: 1 } } } });
    expect(spec.positive).toMatch(/"1\+1 GRATIS" as a bold, eye-catching deal badge/);
    expect(spec.positive).toContain('"Glow in 7 days"');
  });

  it('paints two combined deals and free shipping', () => {
    const spec = build({ text: { mode: 'in-model', offer: { price: { kind: 'percent', percent: 20 }, bundle: { buy: 1, free: 1 }, freeShipping: true } } });
    expect(spec.positive).toMatch(/"-20%" as a bold, eye-catching deal badge/);
    expect(spec.positive).toMatch(/"1\+1 GRATIS" as a second deal badge/);
    expect(spec.positive).toMatch(/"GRATIS VERZENDING" as a small, clean label with a delivery-truck icon/);
    expect(spec).toMatchSnapshot();
  });

  it('hands the resolved texts to the overlay', () => {
    const spec = build({ text: { mode: 'overlay', offer: { price: { kind: 'percent', percent: 25 }, bundle: { buy: 2, free: 1 }, freeShipping: true } } });
    expect(spec.overlayText).toEqual({ deal: '-25%', price: '€15', wasPrice: '€20', bundle: '2+1 GRATIS', shipping: 'GRATIS VERZENDING' });
    expect(spec.positive).not.toContain('€15');
  });

  it('refuses a price offer for a product without a standard price', () => {
    expect(() => build({ product: { ...product, priceCents: null }, text: { mode: 'in-model', offer: STANDARD } })).toThrow(/standard price/);
  });
});

describe('offers in carousels', () => {
  const plan = sampleCarouselPlan({ product, language: 'nl' });
  const slide = (role: 'problem' | 'solution' | 'conversion', offer?: Offer) =>
    build({ template: findTemplate('product-carousel')!, aspectRatio: '3:4', slide: { role, plan, ...(offer ? { offer } : {}) } });

  it('shows the offer on the last slide only, above the buy button', () => {
    const last = slide('conversion', offer({ kind: 'percent', percent: 50 }));
    expect(last.positive).toMatch(/deal badge reading "-50%"/);
    expect(last.positive).toMatch(/old price "€20" small and crossed out .* new price "€10"/);
    expect(slide('problem', offer({ kind: 'percent', percent: 50 })).positive).not.toContain('-50%');
    expect(slide('solution', offer({ kind: 'percent', percent: 50 })).positive).not.toContain('€10');
  });

  it('writes the deal in the carousel language and leaves slides without an offer unchanged', () => {
    const english = build({
      template: findTemplate('product-carousel')!,
      aspectRatio: '3:4',
      slide: { role: 'conversion', plan: { ...plan, language: 'en' }, offer: { price: NONE, bundle: { buy: 1, free: 3 } } },
    });
    expect(english.positive).toContain('"BUY 1 GET 3 FREE"');
    expect(slide('conversion').positive).not.toMatch(/price block|deal badge/);
  });

  it('shows two deals and free shipping together on the last slide', () => {
    const last = slide('conversion', { price: { kind: 'sale', salePriceCents: 1495 }, bundle: { buy: 2, free: 1 }, freeShipping: true });
    expect(last.positive).toMatch(/deal badge reading "2\+1 GRATIS"/);
    expect(last.positive).toMatch(/old price "€20" small and crossed out .* new price "€14,95"/);
    expect(last.positive).toMatch(/delivery-truck icon reading "GRATIS VERZENDING"/);
    const both = slide('conversion', { price: { kind: 'percent', percent: 20 }, bundle: { buy: 1, free: 1 } });
    expect(both.positive).toMatch(/two bold deal badges side by side reading "-20%" and "1\+1 GRATIS"/);
  });

  it('refuses a sale price that is not lower than the standard price', () => {
    expect(() => slide('conversion', offer({ kind: 'sale', salePriceCents: 4000 }))).toThrow(/lower than the standard price/);
  });

  it('tells the planner about the deal without letting it write the numbers', () => {
    const request = new CarouselPlannerV1().request({ product, language: 'nl', offer: { bundle: '1+3 GRATIS', price: '€40', shipping: 'GRATIS VERZENDING' } });
    expect(request.prompt).toContain('bundle deal "1+3 GRATIS"');
    expect(request.prompt).toContain('"GRATIS VERZENDING"');
    expect(request.prompt).toMatch(/do not put prices, percentages, the deals or free shipping in any copy/);
    expect(new CarouselPlannerV1().request({ product, language: 'nl' }).prompt).not.toContain('price offer');
  });
});
