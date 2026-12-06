import { describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { solidPng } from '@ellie/ai-providers';
import { loadSeedPresets } from '@ellie/mod-prompt-library/server';
import { SafeAreaData } from '@ellie/mod-prompt-library/contracts';
import { EditDocument, TEXT_LAYOUT, type SlideOverlayContent, type TextLayer } from '../contracts';
import { wrapText } from '../domain/default-layers';
import { benefitIcon, carouselLayers } from '../domain/carousel-layers';
import { measureEm, renderEdit } from '../server/renderer';

const presets = loadSeedPresets();
const area = SafeAreaData.parse(presets.find((p) => p.category === 'safe-areas' && (p.data as { aspectRatio: string }).aspectRatio === '3:4')!.data).safeArea;

const problem: SlideOverlayContent = { role: 'problem', headline: 'Koude benen in je rokje?', captions: ['Je wilt een rokje aan…', '…maar je bevriest bij de bushalte.'] };
const solution: SlideOverlayContent = { role: 'solution', headline: 'Zo blijf je warm', lines: ['Zachte fleece aan de binnenkant.', 'Warm tot -5 graden.'] };
const conversion: SlideOverlayContent = {
  role: 'conversion',
  title: 'Thermo panty',
  benefits: [
    { label: 'Fleece aan de binnenkant', icon: 'thermometer' },
    { label: 'Warm tot -5 graden', icon: 'sun' },
    { label: 'Dekkend: 200 denier', icon: 'shield' },
  ],
  claim: 'Warm én flatteus',
  cta: 'Shop via het winkelmandje',
  offer: { price: '€15,99', wasPrice: '€19,99', deal: '-20%', bundle: '1+1 GRATIS', shipping: 'Gratis verzending' },
};
const palette = { primary: '#1E3A8A', secondary: '#F59E0B', accent: '#DC2626', text: '#111111', background: '#FDF6EC' };

/** Vertical extent of a layer as the renderer draws it (real fonts, same wrapping). */
const span = (l: TextLayer) => {
  const pad = l.background ? TEXT_LAYOUT.padX * 2 : 0;
  const icon = l.icon ? TEXT_LAYOUT.icon + TEXT_LAYOUT.iconGap : 0;
  const lines = wrapText(l.text, (l.width * 0.75) / l.size - pad, (s) => measureEm(s, l.font, l.weight) + icon).length;
  const h = l.size * (lines * TEXT_LAYOUT.lineHeight + (l.background ? TEXT_LAYOUT.padY * 2 : 0));
  return [l.y - h / 2, l.y + h / 2] as const;
};

/** Full box of a layer (fractions of a 3:4 canvas), as the renderer draws it. */
const box = (l: TextLayer) => {
  const [top, bottom] = span(l);
  const pad = l.background ? TEXT_LAYOUT.padX * 2 : 0;
  const icon = l.icon ? TEXT_LAYOUT.icon + TEXT_LAYOUT.iconGap : 0;
  const lines = wrapText(l.text, (l.width * 0.75) / l.size - pad, (s) => measureEm(s, l.font, l.weight) + icon);
  const w = (Math.max(...lines.map((line) => measureEm(line, l.font, l.weight) + icon)) + pad) * l.size / 0.75;
  return { left: l.x - w / 2, right: l.x + w / 2, top, bottom };
};
const overlaps = (a: ReturnType<typeof box>, r: { x: number; y: number; w: number; h: number }) =>
  a.left < r.x + r.w && a.right > r.x && a.top < r.y + r.h && a.bottom > r.y;

/** A standing person in the centre: head on top, the product (tights) on the legs. */
const person = [
  { label: 'head', x: 0.38, y: 0.14, w: 0.22, h: 0.16 },
  { label: 'product', x: 0.35, y: 0.5, w: 0.3, h: 0.42 },
];
/** The sales slide: person with the product on the right. */
const right = [
  { label: 'head', x: 0.6, y: 0.2, w: 0.2, h: 0.14 },
  { label: 'product', x: 0.55, y: 0.36, w: 0.3, h: 0.5 },
];
type FocusBoxes = { label: string; x: number; y: number; w: number; h: number }[];
const inset = { label: 'inset', x: 0.04, y: 0.62, w: 0.3, h: 0.24 };

describe('carouselLayers around the measured focus', () => {
  const full = {
    ...conversion,
    benefits: [...(conversion as { benefits: { label: string; icon: string }[] }).benefits, { label: 'Niet doorschijnend', icon: 'check' }, { label: 'Maten S tot XL', icon: 'check' }],
    claim: 'Alleen zolang de actie loopt',
    title: 'WarmLegs Thermo panty met fleece',
  } as SlideOverlayContent;

  it('never covers a focus part, and keeps every layer on the image', () => {
    const cases: [SlideOverlayContent, typeof person][] = [
      [{ ...problem, focus: person }, person],
      [{ ...solution, focus: [...person, inset] }, [...person, inset]],
      [{ ...conversion, focus: right }, right],
      [{ ...full, focus: right }, right],
    ];
    for (const [content, focus] of cases) {
      const layers = carouselLayers(content, area, '3:4', palette, measureEm);
      expect(() => EditDocument.parse({ version: 1, layers })).not.toThrow();
      for (const layer of layers) {
        const b = box(layer);
        for (const part of focus) expect(overlaps(b, part), `${content.role}: "${layer.text}" covers the ${part.label}`).toBe(false);
        expect(b.left).toBeGreaterThanOrEqual(0);
        expect(b.right).toBeLessThanOrEqual(1);
        expect(b.top).toBeGreaterThanOrEqual(0);
        expect(b.bottom).toBeLessThanOrEqual(1);
      }
      // Blocks don't overlap each other either.
      for (const [i, a] of layers.entries()) for (const c of layers.slice(i + 1)) expect(overlaps(box(a), { x: box(c).left, y: box(c).top, w: box(c).right - box(c).left, h: box(c).bottom - box(c).top }), `"${a.text}" overlaps "${c.text}"`).toBe(false);
    }
  });

  it('puts the headline above the head and the captions below it; benefits are shadowed text without a panel', () => {
    const [headline, ...captions] = carouselLayers({ ...problem, focus: person }, area, '3:4', null, measureEm);
    expect(box(headline!).bottom).toBeLessThanOrEqual(person[0]!.y);
    for (const c of captions) expect(c.y).toBeGreaterThan(0.5);
    const benefit = carouselLayers({ ...conversion, focus: right }, area, '3:4', palette, measureEm).find((l) => l.id === 'benefit-1')!;
    expect(benefit).toMatchObject({ background: null, shadow: true, color: '#FFFFFF' });
    expect(benefit.x).toBeLessThan(right[1]!.x);
  });

  it('keeps the head and the inset free when the person fills the frame (measured on real slides)', () => {
    const filled: [SlideOverlayContent, FocusBoxes][] = [
      [problem, [{ label: 'head', x: 0.404, y: 0.02, w: 0.235, h: 0.169 }, { label: 'product', x: 0.292, y: 0.133, w: 0.376, h: 0.491 }, { label: 'product', x: 0.401, y: 0.793, w: 0.137, h: 0.166 }]],
      [solution, [{ label: 'head', x: 0.396, y: 0.019, w: 0.241, h: 0.177 }, { label: 'inset', x: 0.009, y: 0.632, w: 0.361, h: 0.276 }, { label: 'product', x: 0.427, y: 0.477, w: 0.185, h: 0.345 }]],
      [full, [{ label: 'head', x: 0.542, y: 0.03, w: 0.34, h: 0.262 }, { label: 'product', x: 0.634, y: 0.291, w: 0.158, h: 0.192 }, { label: 'product', x: 0.237, y: 0.511, w: 0.518, h: 0.455 }]],
    ];
    for (const [content, focus] of filled) {
      const layers = carouselLayers({ ...content, focus }, area, '3:4', palette, measureEm);
      for (const layer of layers) {
        for (const part of focus.filter((f) => f.label !== 'product')) expect(overlaps(box(layer), part), `${content.role}: "${layer.text}" covers the ${part.label}`).toBe(false);
      }
    }
  });

  it('falls back to the fixed zones when the focus leaves no room', () => {
    const everything = [{ label: 'product', x: 0, y: 0, w: 1, h: 1 }];
    const layers = carouselLayers({ ...problem, focus: everything }, area, '3:4', null, measureEm);
    expect(layers.map((l) => l.text)).toEqual([problem.headline, ...(problem as { captions: string[] }).captions]);
  });

  it('renders', async () => {
    const photo = solidPng(768, 1024, [150, 140, 130]);
    for (const [name, content] of [['focus-problem', { ...problem, focus: person }], ['focus-solution', { ...solution, focus: [...person, inset] }], ['focus-conversion', { ...full, focus: right }]] as const) {
      const out = await renderEdit(photo, { version: 1, layers: carouselLayers(content as SlideOverlayContent, area, '3:4', palette, measureEm) }, 'image/png');
      expect((await sharp(out.data).metadata()).width).toBe(768);
      if (process.env.CAROUSEL_PREVIEW_DIR) writeFileSync(join(process.env.CAROUSEL_PREVIEW_DIR, `${name}.png`), out.data);
    }
  });
});

describe('carouselLayers', () => {
  it('lays out every role inside the safe area, as a valid edit document', () => {
    for (const content of [problem, solution, conversion]) {
      const layers = carouselLayers(content, area, '3:4', palette, measureEm);
      expect(() => EditDocument.parse({ version: 1, layers })).not.toThrow();
      for (const layer of layers) {
        const [top, bottom] = span(layer);
        expect(top).toBeGreaterThanOrEqual(area.y - 0.005);
        expect(bottom).toBeLessThanOrEqual(area.y + area.h + 0.005);
      }
    }
  });

  it('puts the problem headline on top and the captions at the bottom, in reading order', () => {
    const [headline, first, second] = carouselLayers(problem, area, '3:4', null, measureEm);
    expect(headline!.text).toBe(problem.headline);
    expect(headline!.y).toBeLessThan(area.y + area.h * 0.25);
    expect(first!.y).toBeGreaterThan(area.y + area.h * 0.65);
    expect(second!.y).toBeGreaterThan(first!.y);
  });

  it('puts the solution headline on top and the lines bottom right, clear of the inset', () => {
    const [headline, ...lines] = carouselLayers(solution, area, '3:4', null, measureEm);
    expect(headline!.y).toBeLessThan(area.y + area.h * 0.25);
    expect(lines.map((l) => l.text)).toEqual(solution.lines);
    for (const line of lines) {
      expect(line.y).toBeGreaterThan(area.y + area.h * 0.6);
      expect(line.x).toBeGreaterThan(0.5);
    }
  });

  it('builds the sales slide: benefits with icons, claim, offer badges, price pair and CTA without overlaps in the column', () => {
    const layers = carouselLayers(conversion, area, '3:4', palette, measureEm);
    const byId = Object.fromEntries(layers.map((l) => [l.id, l]));
    expect(Object.keys(byId).sort()).toEqual(['benefit-1', 'benefit-2', 'benefit-3', 'bundle', 'claim', 'cta', 'deal', 'price', 'shipping', 'title', 'was-price'].sort());
    expect(byId['benefit-1']!.icon).toEqual({ name: 'flame', position: 'before' });
    expect(byId['cta']!.icon).toEqual({ name: 'shopping-cart', position: 'after' });
    expect(byId['was-price']!.strike).toBe(true);
    expect(byId['was-price']!.x).toBeLessThan(byId['price']!.x);
    expect(byId['price']!.y).toBeLessThan(byId['cta']!.y);
    expect(byId['deal']!.background).toBe(palette.accent);

    const column = ['benefit-1', 'benefit-2', 'benefit-3', 'claim', 'deal', 'bundle', 'shipping'].map((id) => byId[id]!);
    for (let i = 1; i < column.length; i++) expect(column[i]!.y).toBeGreaterThanOrEqual(column[i - 1]!.y);
    expect(span(column.at(-1)!)[1]).toBeLessThan(span(byId['price']!)[0]);
  });

  it('shrinks a full sales column (5 benefits, long claim, every offer text) until it clears the price', () => {
    const full: SlideOverlayContent = {
      ...conversion,
      title: 'WarmLegs Thermo panty',
      benefits: [...(conversion as { benefits: { label: string; icon: string }[] }).benefits, { label: 'Niet doorschijnend', icon: 'check' }, { label: 'Maten S tot XL', icon: 'check' }],
      claim: 'Alleen zolang de actie loopt',
    };
    const layers = carouselLayers(full, area, '3:4', palette, measureEm);
    const column = layers.filter((l) => /^(benefit|claim|deal|bundle|shipping)/.test(l.id));
    const price = layers.filter((l) => l.id === 'price' || l.id === 'was-price');
    const title = layers.find((l) => l.id === 'title')!;
    expect(Math.max(...column.map((l) => span(l)[1]))).toBeLessThan(Math.min(...price.map((l) => span(l)[0])));
    expect(Math.min(...column.map((l) => span(l)[0]))).toBeGreaterThan(span(title)[1]);
  });

  it('works without an offer or a house style (neutral look)', () => {
    const layers = carouselLayers({ ...conversion, offer: {} }, area, '3:4');
    expect(layers.some((l) => l.role === 'price' || l.role === 'deal')).toBe(false);
    expect(layers.find((l) => l.id === 'title')!.background).toBe('#FFFFFF');
  });

  it('maps benefit icons, with a check mark for unknown names', () => {
    expect(benefitIcon('bolt')).toBe('zap');
    expect(benefitIcon('unknown')).toBe('check');
  });

  it('renders the three slides', async () => {
    const base = solidPng(768, 1024, [120, 140, 160]);
    for (const content of [problem, solution, conversion]) {
      const out = await renderEdit(base, { version: 1, layers: carouselLayers(content, area, '3:4', palette, measureEm) }, 'image/png');
      expect(out.data.length).toBeGreaterThan(1000);
      // Set CAROUSEL_PREVIEW_DIR to look at the layouts.
      if (process.env.CAROUSEL_PREVIEW_DIR) writeFileSync(join(process.env.CAROUSEL_PREVIEW_DIR, `${content.role}.png`), out.data);
    }
  });
});
