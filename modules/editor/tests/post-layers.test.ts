import { describe, expect, it } from 'vitest';
import { EditDocument, POST_TEXT_LAYOUTS, TEXT_LAYOUT, type PostSlideContent, type TextLayer } from '../contracts';
import { postLayers } from '../domain/post-layers';
import { textCoverage } from '../domain/text-overlap';
import { COVER_LIMIT, type FocusBox } from '../contracts';

const RATIO = 9 / 16;
/** Rough box of a laid-out layer (the estimate measure: 0.5–0.6 em per character). */
function box(layer: TextLayer) {
  const em = layer.text.length * { display: 0.6, sans: 0.5, tiktok: 0.55 }[layer.font];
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
    // TikTok's own text style: TikTok Sans, no arrow stickers or buttons for the call to action.
    expect(stickers.some((s) => s.shape === 'arrow-down')).toBe(false);
    expect(stickers.some((s) => s.shape === 'arrow-right')).toBe(true);
    for (const layer of layers.filter((l) => !l.id.startsWith('board'))) expect(layer.font).toBe('tiktok');
  });

  it('writes the call to action as a line of text with pointing emoji, in the copy\'s style', () => {
    const { layers } = postLayers({ layout: 'caption-bottom', texts: ['Nooit meer koude tenen'], cta: 'Klik op het winkelmandje 🛒', swipeArrow: false }, '9:16');
    const cta = layers.find((l) => l.role === 'cta')!;
    expect(cta).toMatchObject({ text: 'Klik op het winkelmandje 👇👇', color: '#FFFFFF', background: null, outline: '#000000' });
    expect(box(layers[0]!).bottom).toBeLessThanOrEqual(box(cta).top + 0.001);
  });

  it('sizes copy like TikTok text: 3.5–4.5% of the height, at most ~70% of the width', () => {
    for (const layout of ['caption-bottom', 'caption-center', 'caption-outline', 'top-outline'] as const) {
      const { layers } = postLayers({ layout, texts: TEXTS[layout], swipeArrow: false }, '3:4');
      for (const layer of layers) {
        expect(layer.size).toBeGreaterThanOrEqual(0.035);
        expect(layer.size).toBeLessThanOrEqual(0.045);
        expect(layer.width).toBeLessThanOrEqual(0.72);
      }
    }
  });

  it('puts benefits and labels on white bars with black text', () => {
    const { layers } = postLayers({ layout: 'ad-benefits', texts: TEXTS['ad-benefits'], swipeArrow: false }, '9:16');
    for (const layer of layers) expect(layer).toMatchObject({ color: '#000000', background: '#FFFFFF' });
  });

  it('puts the two sign texts above the left and the right booth', () => {
    const { layers } = postLayers({ layout: 'two-boards', texts: TEXTS['two-boards'], swipeArrow: false }, '9:16');
    expect(layers.map((l) => l.text)).toEqual(TEXTS['two-boards']);
    expect(layers[0]!.x).toBeLessThan(0.5);
    expect(layers[1]!.x).toBeGreaterThan(0.5);
  });

  it('writes yellow capitals with a black outline', () => {
    const { layers } = postLayers({ layout: 'yellow-caps', texts: ['dit wist ik niet'], swipeArrow: false }, '9:16');
    expect(layers[0]).toMatchObject({ text: 'DIT WIST IK NIET', color: '#FCE14B', outline: '#000000' });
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
    // Just under the 'large' size (30% of the image), so text may not go on it.
    const focus = [{ label: 'head', x: 0.3, y: 0.15, w: 0.4, h: 0.15 }, { label: 'product', x: 0.1, y: 0.4, w: 0.76, h: 0.38 }];
    const { layers } = postLayers({ layout: 'caption-bottom', texts: ['Alles tegelijk klaar dankzij de dubbele lades'], swipeArrow: false, focus }, '9:16');
    expect(box(layers[0]!).bottom).toBeLessThanOrEqual(0.4);
  });

  it('never shrinks a caption to an unreadable size to squeeze it beside the focus', () => {
    const focus = [{ label: 'person', x: 0.05, y: 0.08, w: 0.9, h: 0.62 }];
    const { layers } = postLayers({ layout: 'caption-bottom', texts: ['Ik trok deze kicks aan en ineens klopt alles'], swipeArrow: false, focus }, '9:16');
    expect(layers[0]!.size).toBeGreaterThanOrEqual(0.042 * 0.85);
  });

  /** The call to action's box (estimate measure, as the layout uses by default). */
  function buttonReach(layers: TextLayer[]) {
    const cta = layers.find((l) => l.role === 'cta')!;
    const { top, bottom } = box(cta);
    const half = Math.min(cta.width, (cta.text.length * 0.55 * cta.size) / RATIO) / 2;
    return { left: cta.x - half, right: cta.x + half, top, bottom, cta };
  }
  const covers = (r: { left: number; right: number; top: number; bottom: number }, f: { x: number; y: number; w: number; h: number }) =>
    r.left < f.x + f.w && f.x < r.right && r.top < f.y + f.h && f.y < r.bottom;

  it('keeps the call to action and its arrows off a product beside the middle of its band', () => {
    const focus = [{ label: 'product', x: 0.64, y: 0.55, w: 0.28, h: 0.25 }];
    const { layers } = postLayers({ layout: 'caption-outline', texts: ['De oplossing'], cta: 'Scoor hem nu', swipeArrow: false, focus }, '9:16');
    expect(covers(buttonReach(layers), focus[0]!)).toBe(false);
  });

  it('moves the call to action above shoes that fill the bottom of the photo, with the copy above it', () => {
    const focus = [
      { label: 'head', x: 0.4, y: 0.05, w: 0.2, h: 0.12 },
      { label: 'other', x: 0.3, y: 0.15, w: 0.4, h: 0.6 },
      { label: 'product', x: 0.36, y: 0.72, w: 0.3, h: 0.09 },
    ];
    const texts = ['Glanzende lak, stevige blokhak en een schattig strikje ✨', 'In TikTok Shop is deze nu veel voordeliger!'];
    const { layers } = postLayers({ layout: 'caption-bottom', texts, cta: 'Tik snel op het winkelmandje 🛒', swipeArrow: false, focus }, '9:16');
    const reach = buttonReach(layers);
    expect(covers(reach, focus[2]!)).toBe(false);
    expect(covers(reach, focus[0]!)).toBe(false);
    for (const layer of layers.filter((l) => l.role !== 'cta')) expect(box(layer).bottom).toBeLessThanOrEqual(reach.top + 0.001);
  });

  it('replaces the planner\'s own arrows in the call to action by two pointing emoji', () => {
    const { layers } = postLayers({ layout: 'caption-bottom', texts: ['Nooit meer koude tenen'], cta: 'Scoor ze snel hieronder 👇', swipeArrow: false }, '9:16');
    expect(layers.find((l) => l.role === 'cta')!.text).toBe('Scoor ze snel hieronder 👇👇');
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

  it('3:4 (Daily Drops): the copy and call to action may go lower, the bottom tenth stays free', () => {
    const content: PostSlideContent = { layout: 'caption-bottom', texts: TEXTS['caption-bottom'], cta: 'Haal hem nu', swipeArrow: false };
    const tall = postLayers(content, '9:16').layers.find((l) => l.role === 'cta')!;
    const daily = postLayers(content, '3:4').layers.find((l) => l.role === 'cta')!;
    expect(tall.y).toBeLessThan(0.8);
    expect(daily.y).toBeGreaterThan(tall.y + 0.05);
    expect(daily.y).toBeLessThan(0.9);
  });
  describe('never on a face or the product (Daily Drops, 3:4)', () => {
    // Cases seen in real drops: a close selfie filling the frame, a product on a table, a person beside the product.
    const selfie: FocusBox[] = [{ label: 'head', x: 0.18, y: 0.12, w: 0.64, h: 0.5 }];
    const lamp: FocusBox[] = [{ label: 'product', x: 0.12, y: 0.42, w: 0.76, h: 0.46 }];
    const all = (layout: PostSlideContent['layout'], texts: string[], focus: FocusBox[], extra: Partial<PostSlideContent> = {}) =>
      postLayers({ layout, texts, swipeArrow: false, focus, ...extra }, '3:4');

    it('yellow capitals go under the chin or above the head, not on the mouth', () => {
      const out = all('yellow-caps', ['wdym you want to sit in the dark outside'], selfie);
      expect(out.coverage!.head).toBeLessThanOrEqual(COVER_LIMIT);
      expect(out.layers[0]!.text).toBe('WDYM YOU WANT TO SIT IN THE DARK OUTSIDE');
    });

    it('a top line moves off a face at the top of the frame', () => {
      const out = all('top-outline', ['Waarom zegt niemand dit?', 'serieus'], [{ label: 'head', x: 0.2, y: 0.02, w: 0.6, h: 0.4 }]);
      expect(out.coverage!.head).toBeLessThanOrEqual(COVER_LIMIT);
    });

    it('benefits stay beside or above a big product', () => {
      const out = all('ad-benefits', ['Glazen schaal om alles helder te zien', 'Krachtig vermogen van 1700 Watt', 'Handig airfryen, braden en warmhouden'], lamp);
      expect(out.coverage!.product).toBeLessThanOrEqual(COVER_LIMIT);
    });

    it('the call to action is left out rather than put on a product that fills the lower half', () => {
      // Just under the 'large' size (a worn product may carry the button, a lantern on a table not).
      const out = all('caption-outline', ['It literally expands into a full lantern'], [{ label: 'product', x: 0.12, y: 0.32, w: 0.76, h: 0.38 }, { label: 'product', x: 0.05, y: 0.7, w: 0.9, h: 0.2 }], { cta: 'Tap the shopping cart' });
      expect(out.layers.some((l) => l.role === 'cta')).toBe(false);
      expect(out.coverage!.product).toBeLessThanOrEqual(COVER_LIMIT);
    });

    it('with no free spot at all, keeps the hook and picks the edge that covers the face least (the top of the forehead)', () => {
      const filled: FocusBox[] = [{ label: 'head', x: 0.05, y: 0.08, w: 0.9, h: 0.5 }, { label: 'product', x: 0.05, y: 0.6, w: 0.9, h: 0.28 }];
      const texts = ['Mijn reactie als hij snapt dat echte bloemen na 3 dagen doodgaan', 'Swipe voor de slimste oplossing'];
      const out = all('caption-bottom', texts, filled);
      expect(out.layers.map((l) => l.text)).toEqual([texts[0]]);
      expect(out.dropped).toBe(1);
      // The face weighs heaviest: only its top edge (hair, forehead), never the eyes or mouth; the product stays free.
      expect(out.coverage!.head).toBeLessThan(0.1);
      expect(out.coverage!.product).toBe(0);
      expect(out.layers[0]!.y).toBeLessThan(0.12);
    });

    it('leaves the button out when it took the only spot the caption had beside a big face', () => {
      // Seen in a real drop: head fills the top half, a small product below it on the right, the free strip low on the left.
      const focus: FocusBox[] = [{ label: 'head', x: 0, y: 0, w: 0.77, h: 0.54 }, { label: 'product', x: 0.43, y: 0.43, w: 0.21, h: 0.26 }];
      const out = all('caption-outline', ['Wanneer je badkamer eindelijk naar spa ruikt'], focus, { cta: 'Tik snel op het winkelmandje' });
      expect(out.coverage!.product).toBeLessThanOrEqual(COVER_LIMIT);
      expect(out.coverage!.head).toBeLessThanOrEqual(COVER_LIMIT);
    });

    it('reports nothing without a measurement, and the coverage of what it placed with one', () => {
      expect(postLayers({ layout: 'caption-bottom', texts: ['Hoi'], swipeArrow: false }, '3:4').coverage).toBeNull();
      const out = all('caption-bottom', ['Toen ik dit zag wist ik het meteen'], [{ label: 'product', x: 0.3, y: 0.5, w: 0.4, h: 0.3 }]);
      expect(out.coverage).toEqual({ head: 0, product: 0, largeProduct: 0 });
      expect(out.covered).toBe(false);
      expect(out.dropped).toBe(0);
    });
  });
});

describe('text spot (the room the image was composed with)', () => {
  const content = (spot: PostSlideContent['spot'], focus?: FocusBox[]): PostSlideContent => ({ layout: 'caption-bottom', texts: ['Toen ik dit zag wist ik het meteen', 'echt waar'], swipeArrow: false, spot, ...(focus ? { focus } : {}) });

  it('without a measurement the copy goes to the spot', () => {
    const top = postLayers(content('top'), '3:4').layers;
    expect(Math.max(...top.map((l) => l.y))).toBeLessThan(0.4);
    const left = postLayers(content('left'), '3:4').layers;
    for (const l of left) expect(l.x + l.width / 2).toBeLessThanOrEqual(0.5 + 1e-6);
    const chin = postLayers(content('under-chin'), '3:4').layers;
    expect(Math.min(...chin.map((l) => l.y))).toBeGreaterThan(0.42);
  });

  it('with a measurement the spot comes first, still clear of the focus', () => {
    // A product low in the middle: the spot "top" is free, so the copy goes there (not to the bottom it would pick by layout).
    const focus: FocusBox[] = [{ label: 'product', x: 0.25, y: 0.45, w: 0.5, h: 0.35 }];
    const out = postLayers(content('top', focus), '3:4');
    expect(Math.max(...out.layers.map((l) => l.y))).toBeLessThan(0.45);
    expect(out.coverage!.product).toBe(0);
  });

  it('a spot the photo didn\'t keep free is ignored: the copy still goes around the focus', () => {
    const focus: FocusBox[] = [{ label: 'head', x: 0.2, y: 0.05, w: 0.6, h: 0.35 }];
    const out = postLayers(content('top', focus), '3:4');
    expect(out.coverage!.head).toBeLessThanOrEqual(COVER_LIMIT);
  });
});

describe('textCoverage', () => {
  const layer = { id: 't', role: 'custom', text: 'abcdefghij', x: 0.5, y: 0.5, width: 0.9, align: 'center', font: 'sans', weight: 700, size: 0.05, color: '#fff', background: null, shadow: false } as TextLayer;

  it('is the share of the most covered face or product; insets count as product, other parts not at all', () => {
    // estimate: 10 chars × 0.5 em × 0.05 / (3/4) ≈ 0.333 wide, 0.05 × lineHeight high, centred on 0.5.
    const c = textCoverage([layer], [{ label: 'head', x: 0.4, y: 0.4, w: 0.2, h: 0.2 }, { label: 'inset', x: 0, y: 0, w: 0.1, h: 0.1 }, { label: 'other', x: 0.3, y: 0.45, w: 0.4, h: 0.1 }], 3 / 4, (t) => t.length * 0.5);
    expect(c.head).toBeGreaterThan(0.2);
    expect(c.head).toBeLessThan(0.5);
    expect(c.product).toBe(0);
  });
});
