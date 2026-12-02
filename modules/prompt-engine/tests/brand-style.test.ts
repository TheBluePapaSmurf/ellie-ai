import { describe, expect, it } from 'vitest';
import { contrastRatio } from '@ellie/core';
import type { ModelSpec } from '@ellie/mod-models/contracts';
import { loadSeedModels } from '@ellie/mod-models/server';
import { loadSeedPresets } from '@ellie/mod-prompt-library/server';
import { findTemplate } from '@ellie/mod-templates/contracts';
import { BrandStyle, type PromptInput } from '../contracts';
import { brandLook } from '../domain/brand-look';
import { BrandStyleAnalystV1 } from '../domain/brand-style-analyst';
import { sampleCarouselPlan } from '../domain/carousel-planner';
import { PromptEngine } from '../domain/prompt-engine';

const presets = loadSeedPresets();
const OPENAI = loadSeedModels().find((m) => m.key === 'openai-gpt-image-2')! as ModelSpec;
const engine = new PromptEngine();
const analyst = new BrandStyleAnalystV1();

const style = BrandStyle.parse({
  palette: { primary: '#2F5D3A', secondary: '#C9B27C', accent: '#D96C2C', text: '#1B1B1B', background: '#F3EEE3' },
  typography: { headline: 'elegant high-contrast serif', body: 'light humanist sans-serif' },
  graphicStyle: 'thin gold outlines, soft rounded corners, washi-paper texture',
  mood: 'premium, calm, Japanese minimal',
  source: 'edited',
});
const product = { name: 'Matcha Whisk Set', brand: 'Kiyomi Tea', description: null, referenceImageIds: ['img-front'] };

const base = (overrides: Partial<PromptInput> = {}): PromptInput => ({
  template: findTemplate('product-only')!,
  model: OPENAI,
  product,
  aspectRatio: '9:16',
  quality: 'standard',
  text: { mode: 'in-model', content: { headline: 'Perfect schuim', price: '€24,99', cta: 'Shop nu' } },
  ...overrides,
});

describe('brand house style in prompts', () => {
  it('describes the brand look, or a neutral look without a style', () => {
    expect(brandLook(style)).toContain('premium, calm, Japanese minimal');
    expect(brandLook(style)).toContain('accent #D96C2C');
    expect(brandLook(null)).toContain('clean, modern and legible');
  });

  it('styles in-model text in the house style; unbranded text keeps the typography presets', () => {
    const branded = engine.build(base({ product: { ...product, brandStyle: style } }), presets);
    expect(branded.positive).toContain('"€24,99" as the price badge');
    expect(branded.positive).toContain('elegant high-contrast serif');
    expect(branded).toMatchSnapshot();
    const plain = engine.build(base(), presets);
    expect(plain.positive).not.toContain('house style');
  });

  it('gives carousel slides the brand look instead of a fixed template look', () => {
    const plan = sampleCarouselPlan({ product, language: 'nl' });
    const slide = (brandStyle: BrandStyle | null) =>
      engine.build(base({ template: findTemplate('product-carousel')!, aspectRatio: '3:4', text: { mode: 'none' }, product: { ...product, brandStyle }, slide: { role: 'conversion', plan } }), presets);
    const branded = slide(style);
    expect(branded.positive).toContain('thin gold outlines');
    expect(branded.positive).not.toMatch(/torn paper|dark circle|paper-sticker|cream, slightly/);
    expect(branded).toMatchSnapshot();
    expect(slide(null).positive).toContain('clean, modern and legible');
  });
});

describe('BrandStyleAnalyst', () => {
  it('passes the measured colours and asks for a palette without the source field', () => {
    const request = analyst.request({ product, measuredColors: [{ hex: '#2F5D3A', share: 0.6 }] });
    expect(request.prompt).toContain('#2F5D3A (60%)');
    expect(JSON.stringify(request.responseSchema)).toContain('palette');
    expect(JSON.stringify(request.responseSchema)).not.toContain('"source"');
  });

  it('repairs unreadable text colours and marks the style as detected', () => {
    const { source: _source, ...answer } = style;
    const parsed = analyst.parse({ ...answer, palette: { ...answer.palette, text: '#E9E4D8', background: '#F3EEE3' } });
    expect(parsed.source).toBe('detected');
    expect(contrastRatio(parsed.palette.text, parsed.palette.background)).toBeGreaterThanOrEqual(4.5);
    expect(() => analyst.parse({ palette: {} })).toThrow(/incomplete/);
  });
});
