import { describe, expect, it } from 'vitest';
import { EditDocument, POST_TEXT_LAYOUTS, TEXT_LAYOUT, type PostSlideContent, type TextLayer } from '../contracts';
import { postLayers } from '../domain/post-layers';

const RATIO = 9 / 16;
/** Rough box of a laid-out layer (the estimate measure: 0.5–0.6 em per character). */
function box(layer: TextLayer) {
  const em = layer.text.length * (layer.font === 'display' ? 0.6 : 0.5);
  const lines = Math.max(1, Math.ceil(((em * layer.size) / RATIO) / layer.width));
  const h = layer.size * (lines * TEXT_LAYOUT.lineHeight + (layer.background ? TEXT_LAYOUT.padY * 2 : 0));
  return { top: layer.y - h / 2, bottom: layer.y + h / 2 };
}

const TEXTS: Record<(typeof POST_TEXT_LAYOUTS)[number], string[]> = {
  'caption-bottom': ['Toen ik dacht dat mijn huid nooit meer goed kwam', 'tot deze duo'],
  'caption-center': ['Niemand: ik om 2 uur ’s nachts'],
  'caption-outline': ['Mijn moeder toen ze mijn badkamer zag'],
  'top-outline': ['Waarom zegt niemand dit?', 'serieus'],
  'yellow-caps': ['Dit had ik veel eerder moeten weten'],
  'two-boards': ['Tien losse flessen', 'Eén duo voor alles'],
  'ad-benefits': ['Mild voor elke huid', 'Gezicht én lichaam', 'Zichtbaar effect'],
  'corner-label': ['Nu in het winkelmandje'],
  'collage-labels': ['Het hele pakket', 'Twee varianten', 'Zachte textuur'],
};

describe('postLayers', () => {
  it.each(POST_TEXT_LAYOUTS)('%s: a valid document, nothing in the caption zone (bottom fifth)', (layout) => {
    const content: PostSlideContent = { layout, texts: TEXTS[layout], icons: ['leaf', 'heart', 'sparkle'], cta: 'Haal hem nu', swipeArrow: true, offer: { deal: '-20%' } };
    const { layers, stickers } = postLayers(content, '9:16');
    expect(() => EditDocument.parse({ version: 1, layers, stickers })).not.toThrow();
    expect(layers.length).toBeGreaterThan(0);
    for (const layer of layers) {
      // Collage labels sit on each photo; everything else stays above the caption zone.
      expect(box(layer).bottom).toBeLessThanOrEqual(0.81);
      expect(box(layer).top).toBeGreaterThanOrEqual(0);
    }
    expect(stickers.filter((s) => s.shape === 'arrow-down')).toHaveLength(2);
    expect(stickers.some((s) => s.shape === 'arrow-right')).toBe(true);
  });

  it('puts the two sign texts above the left and the right booth', () => {
    const { layers } = postLayers({ layout: 'two-boards', texts: TEXTS['two-boards'], swipeArrow: false }, '9:16');
    expect(layers.map((l) => l.text)).toEqual(TEXTS['two-boards']);
    expect(layers[0]!.x).toBeLessThan(0.5);
    expect(layers[1]!.x).toBeGreaterThan(0.5);
  });

  it('writes yellow capitals with a black outline', () => {
    const { layers } = postLayers({ layout: 'yellow-caps', texts: ['dit wist ik niet'], swipeArrow: false }, '9:16');
    expect(layers[0]).toMatchObject({ text: 'DIT WIST IK NIET', color: '#FFE14D', outline: '#000000' });
  });

  it('keeps captions clear of the measured focus', () => {
    // A person filling the lower middle: the caption goes above or beside it, never over it.
    const focus = [{ label: 'head', x: 0.3, y: 0.35, w: 0.4, h: 0.2 }, { label: 'product', x: 0.3, y: 0.55, w: 0.4, h: 0.22 }];
    const { layers } = postLayers({ layout: 'caption-bottom', texts: ['Dit is de enige die echt werkt'], swipeArrow: false, focus }, '9:16');
    const b = box(layers[0]!);
    const overlaps = (f: (typeof focus)[number]) => b.bottom > f.y && b.top < f.y + f.h && layers[0]!.x + layers[0]!.width / 2 > f.x && layers[0]!.x - layers[0]!.width / 2 < f.x + f.w;
    expect(focus.some(overlaps)).toBe(false);
  });

  it('moves a centred caption off a face in the middle', () => {
    const focus = [{ label: 'face', x: 0.25, y: 0.3, w: 0.5, h: 0.4 }];
    const { layers } = postLayers({ layout: 'caption-center', texts: ['Wanneer je badkamer vol staat met flesjes'], swipeArrow: false, focus }, '9:16');
    const b = box(layers[0]!);
    expect(b.bottom <= 0.3 || b.top >= 0.7).toBe(true);
  });

  it('never squeezes a caption into a narrow column', () => {
    const focus = [{ label: 'animal', x: 0.15, y: 0.15, w: 0.5, h: 0.75 }];
    const { layers } = postLayers({ layout: 'caption-outline', texts: ['Mijn reactie als ik ontdek dat dit voor gezicht én lichaam werkt'], swipeArrow: true, focus }, '9:16');
    for (const layer of layers) expect(layer.width).toBeGreaterThanOrEqual(0.5);
  });

  it('sets the explanation under a short outlined label ("Het probleem:") smaller, below it', () => {
    for (const focus of [undefined, [{ label: 'product', x: 0.3, y: 0.45, w: 0.4, h: 0.3 }]]) {
      const { layers } = postLayers({ layout: 'caption-outline', texts: ['Het probleem:', 'Elke ochtend breekt je potlood en zit je eyeliner scheef'], swipeArrow: false, ...(focus ? { focus } : {}) }, '9:16');
      const [label, why] = layers;
      expect(why!.size).toBeLessThan(label!.size);
      expect(why!.y).toBeGreaterThan(label!.y);
    }
    // A long first line (a meme caption) keeps one size.
    const meme = postLayers({ layout: 'caption-outline', texts: ['Mijn reactie als ik dit ontdek', 'echt waar'], swipeArrow: false }, '9:16').layers;
    expect(meme[1]!.size).toBe(meme[0]!.size);
  });

  it('keeps the right edge free for the swipe arrow and drops an arrow emoji from the copy', () => {
    const { layers } = postLayers({ layout: 'caption-center', texts: ['Ze liep mijn badkamer in en kwam niet meer terug ➡️'], swipeArrow: true }, '9:16');
    expect(layers[0]!.text).toBe('Ze liep mijn badkamer in en kwam niet meer terug');
    expect(layers[0]!.x + layers[0]!.width / 2).toBeLessThanOrEqual(0.885);
  });

  it('puts benefits above the product when there is no measured spot', () => {
    const { layers } = postLayers({ layout: 'ad-benefits', texts: TEXTS['ad-benefits'], swipeArrow: false }, '9:16');
    expect(Math.max(...layers.map((l) => box(l).bottom))).toBeLessThan(0.4);
  });

  it('moves a bottom caption to the top when the product fills the lower half', () => {
    const focus = [{ label: 'head', x: 0.3, y: 0.15, w: 0.4, h: 0.15 }, { label: 'product', x: 0.1, y: 0.4, w: 0.8, h: 0.38 }];
    const { layers } = postLayers({ layout: 'caption-bottom', texts: ['Alles tegelijk klaar dankzij de dubbele lades'], swipeArrow: false, focus }, '9:16');
    expect(box(layers[0]!).bottom).toBeLessThanOrEqual(0.4);
  });

  it('never shrinks a caption to an unreadable size to squeeze it beside the focus', () => {
    const focus = [{ label: 'person', x: 0.05, y: 0.08, w: 0.9, h: 0.62 }];
    const { layers } = postLayers({ layout: 'caption-bottom', texts: ['Ik trok deze kicks aan en ineens klopt alles'], swipeArrow: false, focus }, '9:16');
    expect(layers[0]!.size).toBeGreaterThanOrEqual(0.034 * 0.85);
  });

  /** The button's box including its arrows (estimate measure, as the layout uses by default). */
  function buttonReach(layers: TextLayer[], stickers: { id: string; x: number; y: number }[]) {
    const cta = layers.find((l) => l.role === 'cta')!;
    const arrows = stickers.filter((s) => s.id.startsWith('cta-arrow'));
    const { top, bottom } = box(cta);
    return { left: Math.min(...arrows.map((a) => a.x - 0.025)), right: Math.max(...arrows.map((a) => a.x + 0.025)), top, bottom, cta };
  }
  const covers = (r: { left: number; right: number; top: number; bottom: number }, f: { x: number; y: number; w: number; h: number }) =>
    r.left < f.x + f.w && f.x < r.right && r.top < f.y + f.h && f.y < r.bottom;

  it('keeps the call to action and its arrows off a product beside the middle of its band', () => {
    const focus = [{ label: 'product', x: 0.64, y: 0.55, w: 0.28, h: 0.25 }];
    const { layers, stickers } = postLayers({ layout: 'caption-outline', texts: ['De oplossing'], cta: 'Scoor hem nu', swipeArrow: false, focus }, '9:16');
    expect(covers(buttonReach(layers, stickers), focus[0]!)).toBe(false);
  });

  it('moves the call to action above shoes that fill the bottom of the photo, with the copy above it', () => {
    const focus = [
      { label: 'head', x: 0.4, y: 0.05, w: 0.2, h: 0.12 },
      { label: 'other', x: 0.3, y: 0.15, w: 0.4, h: 0.6 },
      { label: 'product', x: 0.36, y: 0.72, w: 0.3, h: 0.09 },
    ];
    const texts = ['Glanzende lak, stevige blokhak en een schattig strikje ✨', 'In TikTok Shop is deze nu veel voordeliger!'];
    const { layers, stickers } = postLayers({ layout: 'caption-bottom', texts, cta: 'Tik snel op het winkelmandje 🛒', swipeArrow: false, focus }, '9:16');
    const reach = buttonReach(layers, stickers);
    expect(covers(reach, focus[2]!)).toBe(false);
    expect(covers(reach, focus[0]!)).toBe(false);
    for (const layer of layers.filter((l) => l.role !== 'cta')) expect(box(layer).bottom).toBeLessThanOrEqual(reach.top + 0.001);
  });

  it('drops a pointing emoji from the call to action (the button has arrows)', () => {
    const { layers } = postLayers({ layout: 'caption-bottom', texts: ['Nooit meer koude tenen'], cta: 'Scoor ze snel hieronder 👇', swipeArrow: false }, '9:16');
    expect(layers.find((l) => l.role === 'cta')!.text).toBe('Scoor ze snel hieronder');
  });

  it('shows the offer as a corner label and nothing else when there are no texts', () => {
    const { layers } = postLayers({ layout: 'corner-label', texts: [], swipeArrow: false, offer: { price: '€ 24,99', wasPrice: '€ 32,97', bundle: '1+1 GRATIS' } }, '9:16');
    expect(layers).toHaveLength(1);
    expect(layers[0]).toMatchObject({ role: 'deal', text: '€ 24,99 (€ 32,97) · 1+1 GRATIS' });
    expect(layers[0]!.x).toBeLessThan(0.5);
  });

  it('gives each collage photo its own label', () => {
    const { layers } = postLayers({ layout: 'collage-labels', texts: TEXTS['collage-labels'], swipeArrow: false }, '9:16');
    expect(layers.map((l) => Math.floor(l.y * 3))).toEqual([0, 1, 2]);
  });

  it('3:4 (Daily Drops): the copy and button may go lower, the bottom tenth stays free', () => {
    const content: PostSlideContent = { layout: 'caption-bottom', texts: TEXTS['caption-bottom'], cta: 'Haal hem nu', swipeArrow: false };
    const tall = postLayers(content, '9:16').layers.find((l) => l.role === 'cta')!;
    const daily = postLayers(content, '3:4').layers.find((l) => l.role === 'cta')!;
    expect(tall.y).toBeLessThan(0.8);
    expect(daily.y).toBeGreaterThan(tall.y + 0.05);
    expect(daily.y).toBeLessThan(0.9);
  });
});
