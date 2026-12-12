import type { FrameRect } from '@ellie/mod-prompt-library/contracts';
import { readableOn } from '@ellie/core';
import { wrapText } from './default-layers';
import { TEXT_LAYOUT, type BrandPalette, type FocusBox, type IconName, type SlideOverlayContent, type TextLayer } from '../contracts';

/**
 * Text layers for a carousel slide in "overlay" mode, on the full-bleed photo.
 *
 * Normal case: the worker measured where the photo's focus is (head, product, close-up inset; see
 * prompt-engine FocusFinder) and the copy is placed AROUND those parts (focusLayers), so it never
 * covers them. Text may run outside the platform safe zone; the focus itself was asked to stay in it.
 *
 * Fallback (focus unknown): fixed zones the image model was asked to keep calm:
 *
 *   problem     headline at the top, captions stacked up from the bottom
 *   solution    headline on top, lines bottom right (the close-up inset is lower left)
 *   conversion  title on top; benefits, claim and deal badges in the left column;
 *               price and call to action at the bottom
 *
 * Headings, badges, prices and the call to action sit on panels; supporting text (captions, lines,
 * benefits) is plain white with a drop shadow. Colours come from the house style, or a neutral
 * white/ink/red look without one. Everything is an ordinary text layer, editable in the editor.
 */
export function carouselLayers(
  content: SlideOverlayContent,
  area: FrameRect,
  aspectRatio: string,
  palette?: BrandPalette | null,
  measure: MeasureEm = estimateEm,
): TextLayer[] {
  const look = colours(palette);
  const ratio = imageRatio(aspectRatio);
  if (content.focus?.length) {
    for (const obstacles of focusStages(content.focus)) {
      const placed = focusLayers(content, obstacles, look, ratio, measure);
      if (placed) return placed;
    }
  }
  const fit = new Fitter(area, ratio, measure);
  switch (content.role) {
    case 'problem': {
      const headline = fit.layer('headline', 'headline', content.headline, HEADING, look.panel, { width: area.w * 0.9 });
      const captions = content.captions.map((text, i) => fit.layer(`caption-${i + 1}`, 'custom', text, BODY, look.plain, { width: area.w * 0.9 }));
      return [...fit.stackDown([headline], area.y + 0.01), ...fit.stackUp(captions, area.y + area.h - 0.01)];
    }
    case 'solution': {
      const headline = fit.layer('headline', 'headline', content.headline, HEADING, look.panel, { width: area.w * 0.9 });
      // Lines bottom right, beside the close-up inset (lower left).
      const right = { x: area.x + area.w * 0.7, width: area.w * 0.6 };
      const lines = content.lines.map((text, i) => fit.layer(`line-${i + 1}`, 'custom', text, BODY, look.plain, right));
      return [...fit.stackDown([headline], area.y + 0.01), ...fit.stackUp(lines, area.y + area.h - 0.01)];
    }
    case 'conversion':
      return conversion(content, area, fit, look);
  }
}

/** Where text may go around the focus: the whole image minus a small margin. */
export const CANVAS: FrameRect = { x: 0.03, y: 0.02, w: 0.94, h: 0.96 };
/** Space kept free around each focus part and between text blocks. */
export const CLEARANCE = 0.015;
/** Sizes tried per block before giving up on a free spot. */
const SCALES = [1, 0.88, 0.77, 0.67] as const;
/** Scan step for free spots (fraction of the image height). */
const SCAN = 0.005;

export type Rect = { x: number; y: number; w: number; h: number };

/** A block of copy that stays together (rows top → bottom), built for a slot of a given width. */
export interface Block {
  /** top: first free spot from the top; bottom: first free spot from the bottom. */
  from: 'top' | 'bottom';
  maxWidth: number;
  minWidth: number;
  build: (fit: Fitter, scale: number) => TextLayer[][];
}

/**
 * Parts stacked in one column (a head above the product worn on the legs) belong to one person:
 * the body between them is focus too, so they become one rectangle. Side-by-side parts (the
 * close-up inset) stay apart.
 */
export function mergeColumns(focus: readonly Rect[]): Rect[] {
  const out = focus.map((f) => ({ ...f }));
  for (let merged = true; merged; ) {
    merged = false;
    for (let i = 0; i < out.length && !merged; i++) {
      for (let j = i + 1; j < out.length && !merged; j++) {
        const a = out[i]!;
        const b = out[j]!;
        if (Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) <= 0) continue;
        const x = Math.min(a.x, b.x);
        const y = Math.min(a.y, b.y);
        out[i] = { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
        out.splice(j, 1);
        merged = true;
      }
    }
  }
  return out;
}

/** Parts text must never cover, even when the photo leaves no other room: faces and the close-up. */
const ESSENTIAL = new Set(['head', 'inset']);

/**
 * Ever looser sets of what to keep free, best first: the whole person (stacked parts merged), then
 * only the measured parts (text may sit on the body or background between them), then only the
 * head and the inset. Image models often fill the frame, so the later stages matter.
 */
export function focusStages(focus: readonly FocusBox[]): Rect[][] {
  const essential = focus.filter((f) => ESSENTIAL.has(f.label ?? ''));
  const stages = [mergeColumns(focus), [...focus], ...(essential.length && essential.length < focus.length ? [essential] : [])];
  return stages.filter((stage, i) => i === 0 || JSON.stringify(stage) !== JSON.stringify(stages[i - 1]));
}

/**
 * Places each block in the first free spot (scanning from its preferred edge) where it fits beside
 * the focus parts and the blocks placed before it, shrinking it a little when needed. Null when a
 * block finds no spot at all (the caller falls back to fixed zones).
 */
function focusLayers(content: SlideOverlayContent, focus: readonly Rect[], look: Look, ratio: number, measure: MeasureEm): TextLayer[] | null {
  const obstacles: Rect[] = focus.map((f) => ({ x: f.x - CLEARANCE, y: f.y - CLEARANCE, w: f.w + 2 * CLEARANCE, h: f.h + 2 * CLEARANCE }));
  const layers: TextLayer[] = [];
  for (const block of blocksFor(content, look)) {
    const placed = placeBlock(block, obstacles, ratio, measure);
    if (!placed) return null;
    layers.push(...placed.layers);
    obstacles.push({ x: placed.rect.x - CLEARANCE, y: placed.rect.y - CLEARANCE, w: placed.rect.w + 2 * CLEARANCE, h: placed.rect.h + 2 * CLEARANCE });
  }
  return layers;
}

/** The blocks per slide role, in placement order (the most important copy picks its spot first). */
function blocksFor(content: SlideOverlayContent, look: Look): Block[] {
  const scaled = (font: Font, scale: number): Font => ({ ...font, size: font.size * scale });
  const heading = (id: string, text: string): Block => ({
    from: 'top',
    maxWidth: 0.9,
    minWidth: 0.32,
    build: (fit, s) => [[fit.layer(id, 'headline', text, scaled(HEADING, s), look.panel)]],
  });
  const plain = (prefix: string, texts: readonly string[]): Block => ({
    from: 'bottom',
    maxWidth: 0.9,
    // Beside a standing person there is often only a narrow band (≈ 0.3 of the width).
    minWidth: 0.26,
    build: (fit, s) => texts.map((text, i) => [fit.layer(`${prefix}-${i + 1}`, 'custom', text, scaled(BODY, s), look.plain)]),
  });
  switch (content.role) {
    case 'problem':
      return [heading('headline', content.headline), plain('caption', content.captions)];
    case 'solution':
      return [heading('headline', content.headline), plain('line', content.lines)];
    case 'conversion': {
      const price = content.offer.price?.trim();
      const was = content.offer.wasPrice?.trim();
      const buy: Block = {
        from: 'bottom',
        maxWidth: 0.9,
        minWidth: 0.45,
        build: (fit, s) => [
          ...(price || was
            ? [[
                ...(was ? [fit.layer('was-price', 'was-price', was, scaled({ ...BODY, weight: 600 }, s), look.panel, { strike: true })] : []),
                ...(price ? [fit.layer('price', 'price', price, scaled({ ...HEADING, size: 0.05 }, s), look.deal)] : []),
              ]]
            : []),
          [fit.layer('cta', 'cta', content.cta, scaled({ ...HEADING, size: 0.036 }, s), look.button, { icon: { name: 'shopping-cart', position: 'after' } })],
        ],
      };
      const column: Block = {
        from: 'top',
        maxWidth: 0.6,
        minWidth: 0.3,
        build: (fit, s) => sideRows(content, fit, look, s),
      };
      return [heading('title', content.title), buy, column];
    }
  }
}

/** Benefits (plain text with icons), claim, deal badges (side by side when they fit) and shipping. */
function sideRows(content: Extract<SlideOverlayContent, { role: 'conversion' }>, fit: Fitter, look: Look, scale: number): TextLayer[][] {
  const size = (font: Font, base: number): Font => ({ ...font, size: base * scale });
  const badges = (['deal', 'bundle'] as const).flatMap((key) => {
    const text = content.offer[key]?.trim();
    return text ? [fit.layer(key, 'deal', text, size(HEADING, 0.036), look.deal)] : [];
  });
  const pairFits = badges.reduce((sum, b) => sum + fit.width(b), 0) + ROW_GAP * (badges.length - 1) <= fit.slotWidth;
  const shipping = content.offer.shipping?.trim();
  return [
    ...content.benefits.map((b, i) => [fit.layer(`benefit-${i + 1}`, 'custom', b.label, size(BODY, 0.03), look.plain, { align: 'left', icon: { name: benefitIcon(b.icon), position: 'before' } })]),
    [fit.layer('claim', 'custom', content.claim, size(HEADING, 0.03), look.badge)],
    ...(badges.length === 0 ? [] : pairFits ? [badges] : badges.map((b) => [b])),
    ...(shipping ? [[fit.layer('shipping', 'shipping', shipping, size(BODY, 0.026), look.button, { icon: { name: 'truck', position: 'before' } })]] : []),
  ];
}

/** First free spot for a block: scans from its edge, using the widest free span at each height. */
export function placeBlock(block: Block, obstacles: readonly Rect[], ratio: number, measure: MeasureEm, canvas: Rect = CANVAS): { layers: TextLayer[]; rect: Rect } | null {
  const top = canvas.y;
  const bottom = canvas.y + canvas.h;
  for (const scale of SCALES) {
    // Height at full width: the least room this block can need.
    const probe = new Fitter({ ...canvas, w: block.maxWidth, x: 0.5 - block.maxWidth / 2 }, ratio, measure);
    const minHeight = probe.total(block.build(probe, scale));
    const steps = Math.floor((bottom - top - minHeight) / SCAN);
    for (let i = 0; i <= steps; i++) {
      const y0 = block.from === 'top' ? top + i * SCAN : bottom - minHeight - i * SCAN;
      const span = widestFree(obstacles, y0, y0 + minHeight, canvas);
      if (!span || span.w < block.minWidth) continue;
      // Build for this span (capped), then check the real height still fits beside the obstacles.
      const w = Math.min(span.w, block.maxWidth);
      const slot = { x: span.x + (span.w - w) / 2, y: top, w, h: canvas.h };
      const fit = new Fitter(slot, ratio, measure);
      const rows = block.build(fit, scale);
      const h = fit.total(rows);
      const start = block.from === 'top' ? y0 : y0 + minHeight - h;
      if (start < top || start + h > bottom) continue;
      const check = widestFree(obstacles, start, start + h, canvas);
      if (!check || check.x > slot.x + 1e-6 || check.x + check.w < slot.x + slot.w - 1e-6) continue;
      const layers = fit.stackDown(rows, start);
      return { layers, rect: { ...boundsOf(layers, fit), y: start, h } };
    }
  }
  return null;
}

/** The widest stretch of x (within the canvas) that no obstacle covers between y0 and y1. */
function widestFree(obstacles: readonly Rect[], y0: number, y1: number, canvas: Rect): { x: number; w: number } | null {
  const blocked = obstacles
    .filter((o) => o.y < y1 && o.y + o.h > y0)
    .map((o) => [Math.max(canvas.x, o.x), Math.min(canvas.x + canvas.w, o.x + o.w)] as const)
    .filter(([a, b]) => b > a)
    .sort((a, b) => a[0] - b[0]);
  let best: { x: number; w: number } | null = null;
  let cursor = canvas.x;
  for (const [a, b] of [...blocked, [canvas.x + canvas.w, canvas.x + canvas.w] as const]) {
    if (a - cursor > (best?.w ?? 0)) best = { x: cursor, w: a - cursor };
    cursor = Math.max(cursor, b);
  }
  return best;
}

/** Horizontal extent of placed layers (their real, shrink-wrapped boxes). */
function boundsOf(layers: readonly TextLayer[], fit: Fitter): { x: number; w: number } {
  const left = Math.min(...layers.map((l) => l.x - fit.width(l) / 2));
  const right = Math.max(...layers.map((l) => l.x + fit.width(l) / 2));
  return { x: left, w: right - left };
}

/** Benefit icons (prompt-engine BenefitIcon names) as editor icons; unknown names get a check mark. */
const BENEFIT_ICONS: Record<string, IconName> = {
  thermometer: 'flame',
  stretch: 'arrow-up-right',
  ruler: 'check',
  sparkle: 'sparkles',
  heart: 'heart',
  shield: 'shield-check',
  leaf: 'leaf',
  bolt: 'zap',
  clock: 'clock',
  droplet: 'droplet',
  sun: 'sun',
  star: 'star',
  check: 'check',
  gift: 'gift',
  truck: 'truck',
  tag: 'tag',
};
export const benefitIcon = (name: string): IconName => BENEFIT_ICONS[name] ?? 'check';

function conversion(content: Extract<SlideOverlayContent, { role: 'conversion' }>, area: FrameRect, fit: Fitter, look: Look): TextLayer[] {
  const layers: TextLayer[] = [];
  const title = fit.layer('title', 'headline', content.title, HEADING, look.panel, { width: area.w * 0.9 });
  layers.push(...fit.stackDown([title], area.y + 0.01));
  const titleBottom = fit.bottom(layers[0]!);

  // Bottom: the call to action, with the price row right above it.
  const cta = fit.layer('cta', 'cta', content.cta, { ...HEADING, size: 0.036 }, look.button, { width: area.w * 0.9, icon: { name: 'shopping-cart', position: 'after' } });
  const [ctaPlaced] = fit.stackUp([cta], area.y + area.h - 0.01);
  layers.push(ctaPlaced!);
  let bottomTop = fit.top(ctaPlaced!);
  const price = content.offer.price?.trim();
  const was = content.offer.wasPrice?.trim();
  if (price || was) {
    const row = priceRow(fit, area, look, price, was, bottomTop - 0.015);
    layers.push(...row);
    bottomTop = Math.min(...row.map((l) => fit.top(l)));
  }

  // Left column between the title and the price: benefits, claim, then the offer badges (side by side).
  const column = { x: area.x + area.w * 0.31, width: area.w * 0.62 };
  const badges = (['deal', 'bundle'] as const).flatMap((key) => {
    const text = content.offer[key]?.trim();
    return text ? [fit.layer(key, 'deal', text, { ...HEADING, size: 0.036 }, look.deal, column)] : [];
  });
  const shipping = content.offer.shipping?.trim();
  const rows: TextLayer[][] = [
    ...content.benefits.map((b, i) => [fit.layer(`benefit-${i + 1}`, 'custom', b.label, { ...BODY, size: 0.03 }, look.plain, { ...column, align: 'left', icon: { name: benefitIcon(b.icon), position: 'before' } })]),
    [fit.layer('claim', 'custom', content.claim, { ...HEADING, size: 0.03 }, look.badge, column)],
    ...(badges.length ? [badges] : []),
    ...(shipping ? [[fit.layer('shipping', 'shipping', shipping, { ...BODY, size: 0.026 }, look.button, { ...column, icon: { name: 'truck', position: 'before' } })]] : []),
  ];
  layers.push(...fit.stackBetween(rows, titleBottom + 0.025, bottomTop - 0.025));
  return layers;
}

/** The new price large in the accent colour; the old price beside it, smaller and crossed out. */
function priceRow(fit: Fitter, area: FrameRect, look: Look, price: string | undefined, was: string | undefined, bottom: number): TextLayer[] {
  const priceLayer = price ? fit.layer('price', 'price', price, { ...HEADING, size: 0.05 }, look.deal, { width: area.w * 0.6 }) : null;
  const wasLayer = was ? fit.layer('was-price', 'was-price', was, { ...BODY, size: 0.03, weight: 600 }, look.panel, { width: area.w * 0.4, strike: true }) : null;
  const pair = [wasLayer, priceLayer].filter((l): l is TextLayer => l !== null);
  const height = Math.max(...pair.map((l) => fit.height(l)));
  return fit.row(pair, area.x + area.w / 2).map((l) => ({ ...l, y: bottom - height / 2 }));
}

export type Font = Pick<TextLayer, 'font' | 'weight' | 'size'>;
export const HEADING: Font = { font: 'display', weight: 800, size: 0.046 };
export const BODY: Font = { font: 'sans', weight: 700, size: 0.03 };

export type Fill = Pick<TextLayer, 'color' | 'background'> & { shadow?: boolean };
export interface Look {
  /** Headline and caption panels. */
  panel: Fill;
  /** Supporting text (captions, lines, benefits): no panel, white with a drop shadow. */
  plain: Fill & { shadow: true };
  /** The claim sticker. */
  badge: Fill;
  /** Deal badges and the price. */
  deal: Fill;
  /** The call to action and the shipping label. */
  button: Fill;
}

const INK = '#111827';
const PLAIN = { color: '#FFFFFF', background: null, shadow: true } as const;
const SALE_RED = '#E11D48';

export function colours(palette?: BrandPalette | null): Look {
  if (!palette) {
    return {
      panel: { color: INK, background: '#FFFFFF' },
      plain: PLAIN,
      badge: { color: '#FFFFFF', background: INK },
      deal: { color: '#FFFFFF', background: SALE_RED },
      button: { color: '#FFFFFF', background: INK },
    };
  }
  return {
    panel: { color: palette.text, background: palette.background },
    plain: PLAIN,
    badge: { color: readableOn(palette.secondary), background: palette.secondary },
    deal: { color: readableOn(palette.accent), background: palette.accent },
    button: { color: readableOn(palette.primary), background: palette.primary },
  };
}

/** "3:4" → width / height. */
export function imageRatio(aspectRatio: string): number {
  const [w, h] = aspectRatio.split(':').map(Number);
  return w && h ? w / h : 3 / 4;
}

/** Text width in em (at font size 1). The server passes the renderer's real measurement. */
export type MeasureEm = (text: string, font: TextLayer['font'], weight: TextLayer['weight']) => number;

/** Fallback without fonts: average glyph width of the bold display/sans faces (slightly generous). */
const CHAR_EM = { display: 0.6, sans: 0.5, tiktok: 0.55 } as const;
export const estimateEm: MeasureEm = (text, font) => text.length * CHAR_EM[font];
const ROW_GAP = 0.025;
const GAP = 0.014;

/**
 * Lays out layers in one slot: measures each box (wrapped lines × line height + padding, the
 * same TEXT_LAYOUT the renderer uses) so stacks don't overlap, and shrinks a column that would not
 * fit its space. All values are fractions of the image (y and sizes of its height, x and widths of
 * its width).
 */
export class Fitter {
  constructor(
    private readonly area: FrameRect,
    /** Image width / height. */
    private readonly ratio: number,
    private readonly measure: MeasureEm,
  ) {}

  layer(id: string, role: TextLayer['role'], text: string, font: Font, fill: Fill, extra: Partial<TextLayer> = {}): TextLayer {
    return { id, role, text: text.trim(), x: this.area.x + this.area.w / 2, y: 0, width: this.area.w, align: 'center', ...font, shadow: false, ...fill, ...extra };
  }

  /** Width of the slot this fitter lays out in. */
  get slotWidth(): number {
    return this.area.w;
  }

  /** Box height (fraction of the image height). */
  height(layer: TextLayer): number {
    const pad = layer.background ? TEXT_LAYOUT.padY * 2 : 0;
    return layer.size * (this.lines(layer).length * TEXT_LAYOUT.lineHeight + pad);
  }

  /** Box width (fraction of the image width). */
  width(layer: TextLayer): number {
    const pad = layer.background ? TEXT_LAYOUT.padX * 2 : 0;
    const longest = Math.max(...this.lines(layer).map((line) => this.lineEm(layer, line)));
    return Math.min(layer.width, ((longest + pad) * layer.size) / this.ratio);
  }

  top = (layer: TextLayer) => layer.y - this.height(layer) / 2;
  bottom = (layer: TextLayer) => layer.y + this.height(layer) / 2;

  /** Layers side by side, centred as one group on `centreX` (fractions of the image width). */
  row(layers: readonly TextLayer[], centreX: number): TextLayer[] {
    if (layers.length < 2) return [...layers];
    const widths = layers.map((l) => this.width(l));
    const total = widths.reduce((a, b) => a + b, 0) + ROW_GAP * (layers.length - 1);
    // Centred on centreX, but never past the safe area's edges.
    let x = Math.min(Math.max(centreX - total / 2, this.area.x), this.area.x + this.area.w - total);
    return layers.map((layer, i) => {
      const placed = { ...layer, x: x + widths[i]! / 2 };
      x += widths[i]! + ROW_GAP;
      return placed;
    });
  }

  /** Stack from `top` downwards (a row = layers side by side, centred on the first one's x). */
  stackDown(items: readonly (TextLayer | readonly TextLayer[])[], top: number): TextLayer[] {
    let y = top;
    return items.flatMap((item) => {
      const row = Array.isArray(item) ? (item as readonly TextLayer[]) : [item as TextLayer];
      const h = this.rowHeight(row);
      // A lone left-aligned layer starts at the slot's left edge (boxes shrink-wrap around their centre).
      const lone = row.length === 1 && row[0]!.align === 'left' ? [{ ...row[0]!, x: this.area.x + this.width(row[0]!) / 2 }] : row;
      const placed = this.row(lone, lone[0]!.x).map((layer) => ({ ...layer, y: y + h / 2 }));
      y += h + GAP;
      return placed;
    });
  }

  /** Stack upwards so the last item ends at `bottom` (keeps reading order top → bottom). */
  stackUp(items: readonly (TextLayer | readonly TextLayer[])[], bottom: number): TextLayer[] {
    return this.stackDown(items, bottom - this.total(items));
  }

  /** Stack in the space between `top` and `bottom`, shrinking the text until it fits; aligned to the top or centred. */
  stackBetween(rows: readonly (readonly TextLayer[])[], top: number, bottom: number, align: 'start' | 'center' = 'start'): TextLayer[] {
    let current = rows.map((r) => [...r]);
    for (let i = 0; i < 16 && this.total(current) > bottom - top; i++) {
      current = current.map((r) => r.map((l) => ({ ...l, size: Math.max(0.015, l.size * 0.93) })));
    }
    const slack = Math.max(0, bottom - top - this.total(current));
    return this.stackDown(current, align === 'center' ? top + slack / 2 : top);
  }

  private rowHeight(row: readonly TextLayer[]): number {
    return Math.max(...row.map((l) => this.height(l)));
  }

  total(items: readonly (TextLayer | readonly TextLayer[])[]): number {
    const heights = items.map((item) => this.rowHeight(Array.isArray(item) ? (item as readonly TextLayer[]) : [item as TextLayer]));
    return heights.reduce((a, b) => a + b, 0) + GAP * Math.max(0, items.length - 1);
  }

  /** Wrapped lines, as the renderer wraps them (wrapText within the box width minus padding). */
  private lines(layer: TextLayer): string[] {
    const pad = layer.background ? TEXT_LAYOUT.padX * 2 : 0;
    const available = (layer.width * this.ratio) / layer.size - pad;
    return wrapText(layer.text, available, (line) => this.lineEm(layer, line));
  }

  /** Line width in em, with the icon's space (the renderer puts the icon on one line; counting it on every line is the safe side). */
  private lineEm(layer: TextLayer, line: string): number {
    return this.measure(line, layer.font, layer.weight) + (layer.icon ? TEXT_LAYOUT.icon + TEXT_LAYOUT.iconGap : 0);
  }
}
