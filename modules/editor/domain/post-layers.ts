import { postSafeZone } from '@ellie/mod-prompt-library/contracts';
import { COVER_LIMIT, type BrandPalette, type FocusBox, type PostOverlayResult, type PostSlideContent, type PostTextSpot, type StickerLayer, type TextCoverage, type TextLayer } from '../contracts';
import { coverageKind, covers, layerRect, textCoverage } from './text-overlap';
import {
  BODY,
  CLEARANCE,
  Fitter,
  HEADING,
  benefitIcon,
  colours,
  estimateEm,
  mergeColumns,
  imageRatio,
  placeBlock,
  type Block,
  type Fill,
  type Font,
  type MeasureEm,
  type Rect,
} from './carousel-layers';

/**
 * Text, labels and arrows for a post-template slide, set by Ellie on the text-free image (the
 * image model never draws text). One layout per slide (prompt-engine POST_LAYOUTS):
 *
 *   caption-bottom   white text with a soft shadow, low (above the app's caption zone)
 *   caption-center   white text with a soft shadow, in the middle
 *   caption-outline  white with a black outline, in the calmest free spot
 *   top-outline      white with a black outline at the top; a second, smaller line under it
 *   yellow-caps      big yellow capitals with a black outline, lower middle
 *   two-boards       the words of the two signs, above the left and the right booth
 *   ad-benefits      benefits with icons on panels, along the left side
 *   corner-label     the offer as a label top left, plus an optional caption
 *   collage-labels   one caption, or a label on each of the three photos
 *
 * A call to action sits above the caption zone with arrows pointing down; a swipe arrow on the
 * right edge where the template asks for one. Nothing goes in the bottom fifth (TikTok's caption).
 * Where the worker measured the photo's focus (faces, product), text goes around it and never on a
 * face or the product: it shrinks, loses its last lines, or picks the edge that covers them least
 * (`CopyPlacer`); the call to action is left out rather than put on them.
 */
export function postLayers(
  content: PostSlideContent,
  aspectRatio: string,
  palette?: BrandPalette | null,
  measure: MeasureEm = estimateEm,
): PostLayout {
  const ratio = imageRatio(aspectRatio);
  const look = colours(palette);
  const texts = content.texts.map(cleanText).filter(Boolean);
  // The button has its own arrows: a pointing emoji in its text only wraps onto a line of its own.
  const cta = content.cta?.replace(/\s*(?:👇|⬇️|⬇|↓|👉|➡️|➡|→)+\s*$/u, '').trim();
  // With a call to action, the copy stays above it.
  // With a swipe arrow, the copy keeps the right edge free for it (and stays centred).
  const zone = safeZone(aspectRatio);
  const sides = content.swipeArrow ? SWIPE_SIDES : zone.region;
  // The button picks its spot first (never on the product or a face; no free spot = no button,
  // the caption names the shopping cart anyway); the copy stays above it.
  const button = cta ? placeButton(cta, content.focus ?? [], ratio, measure, look.button, zone) : null;
  const copyBottom = button ? Math.min(zone.ctaTop, button.top - BUTTON_GAP) : zone.safeBottom;
  const region: Rect = { ...zone.region, x: sides.x, w: sides.w, h: copyBottom - zone.region.y };
  const fit = new Fitter(region, ratio, measure);
  const place = new CopyPlacer(content.focus ?? [], ratio, measure, content.spot ? spotArea(content.spot, region) : null);
  const layers: TextLayer[] = [];
  const stickers: StickerLayer[] = [];
  const rowsOf = (f: Fitter, ts: readonly string[], font: Font | readonly Font[], fill: Fill & Partial<TextLayer>) =>
    ts.map((t, i) => [f.layer(`text-${i + 1}`, 'custom', t, fontAt(font, i), fill)]);

  switch (content.layout) {
    case 'caption-bottom':
      layers.push(
        ...place.copy(texts, (ts) => plainBlock('bottom', ts, BODY_POST, SHADOW), region, (ts) => fit.stackUp(rowsOf(fit, ts, BODY_POST, SHADOW), bottomOf(region)), { flip: true }),
      );
      break;
    case 'caption-center': {
      // In the middle, unless that's where the face or the product is: then the first free spot around it.
      const font = { ...BODY_POST, size: 0.04 };
      const middle = (ts: readonly string[]) => {
        const rows = rowsOf(fit, ts, font, SHADOW);
        const h = fit.total(rows);
        return fit.stackDown(rows, Math.min(0.5 - h / 2, bottomOf(region) - h));
      };
      layers.push(...place.copy(texts, (ts) => plainBlock('top', ts, font, SHADOW), region, middle));
      break;
    }
    case 'caption-outline': {
      // A short label with a line under it ("Het probleem:" + why): the explanation is smaller.
      const labelled = texts.length > 1 && texts[0]!.split(/\s+/).length <= 3;
      const fonts = labelled ? [OUTLINE_FONT, OUTLINE_SUB] : [OUTLINE_FONT];
      layers.push(...place.copy(texts, (ts) => plainBlock('top', ts, fonts, OUTLINE), region, (ts) => fit.stackDown(rowsOf(fit, ts, fonts, OUTLINE), region.y), { flip: true }));
      break;
    }
    case 'top-outline': {
      // At the top, unless a face is there (a close selfie): then the first free spot, often under the chin.
      const build = (f: Fitter, ts: readonly string[], scale: number) => [
        ...(ts[0] ? [[f.layer('text-1', 'headline', ts[0], { ...HEADING, size: 0.048 * scale }, OUTLINE)]] : []),
        ...(ts[1] ? [[f.layer('text-2', 'custom', ts[1], { ...BODY, size: 0.032 * scale }, OUTLINE)]] : []),
      ];
      const block = (ts: readonly string[]): Block => ({ from: 'top', maxWidth: 0.9, minWidth: 0.5, build: (f, s) => build(f, ts, s) });
      layers.push(...place.copy(texts.slice(0, 2), block, region, (ts) => fit.stackDown(build(fit, ts, 1), region.y), { flip: true }));
      break;
    }
    case 'yellow-caps': {
      const capsRegion: Rect = { ...region, x: 0.07, w: 0.86 };
      const caps = new Fitter(capsRegion, ratio, measure);
      const build = (f: Fitter, ts: readonly string[], scale: number) =>
        ts.map((t, i) => [f.layer(`text-${i + 1}`, 'headline', t.toLocaleUpperCase(), { font: 'display', weight: 800, size: 0.068 * scale }, YELLOW)]);
      const block = (ts: readonly string[]): Block => ({ from: 'bottom', maxWidth: 0.86, minWidth: 0.5, build: (f, s) => build(f, ts, s) });
      // Lower middle without a measurement (the face is asked for in the upper half); with one, the free spot nearest to it.
      layers.push(...place.copy(texts, block, capsRegion, (ts) => caps.stackBetween(build(caps, ts, 1), 0.44, bottomOf(region), 'center'), { flip: true }));
      break;
    }
    case 'two-boards': {
      // The sign texts above each booth: left = the bad choice, right = this product.
      texts.slice(0, 2).forEach((text, i) => {
        const side = new Fitter({ x: i === 0 ? 0.05 : 0.53, y: region.y, w: 0.42, h: 0.3 }, ratio, measure);
        layers.push(...side.stackBetween([[side.layer(`board-${i + 1}`, 'headline', text, { ...HEADING, size: 0.036 }, SIGN)]], 0.07, 0.2, 'center'));
      });
      break;
    }
    case 'ad-benefits': {
      const benefit = (f: Fitter, t: string, i: number, size: number) =>
        f.layer(`benefit-${i + 1}`, 'custom', t, { ...BODY, size }, look.panel, { align: 'left', icon: { name: benefitIcon(content.icons?.[i] ?? 'check'), position: 'before' } });
      // Beside (or above) the product where it was measured; else the calm left side the image keeps free.
      // Narrower panels wrap every benefit over three lines. Fewer benefits rather than one on the product.
      const block = (ts: readonly string[]): Block => ({ from: 'top', maxWidth: 0.7, minWidth: 0.42, build: (f, scale) => ts.map((t, i) => [benefit(f, t, i, 0.03 * scale)]) });
      const column = new Fitter({ x: region.x, y: region.y, w: 0.7, h: region.h }, ratio, measure);
      // From the top: product shots keep the product in the middle and lower half.
      const fixed = (ts: readonly string[]) => column.stackDown(ts.map((t, i) => [benefit(column, t, i, 0.03)]), region.y + 0.04);
      layers.push(...place.copy(texts, block, { ...region, y: 0.16, h: bottomOf(region) - 0.16 }, fixed));
      break;
    }
    case 'corner-label': {
      const label = offerLabel(content.offer);
      if (label) {
        const corner = new Fitter({ x: 0.05, y: region.y, w: 0.6, h: 0.2 }, ratio, measure);
        const offer = (f: Fitter, scale: number) => [[f.layer('offer', 'deal', label, { ...HEADING, size: 0.042 * scale }, look.deal, { align: 'left' })]];
        const block: Block = { from: 'top', maxWidth: 0.6, minWidth: 0.3, build: (f, s) => offer(f, s) };
        layers.push(...place.copy([label], () => block, region, () => corner.stackDown(offer(corner, 1), region.y), { ownPlace: true }));
      }
      if (texts.length) {
        const below = { ...region, y: 0.2, h: bottomOf(region) - 0.2 };
        layers.push(...place.copy(texts, (ts) => plainBlock('bottom', ts, BODY_POST, SHADOW), below, (ts) => fit.stackUp(rowsOf(fit, ts, BODY_POST, SHADOW), bottomOf(region)), { flip: true }));
      }
      break;
    }
    case 'collage-labels': {
      if (texts.length >= 3) {
        // A label at the top of each of the three stacked photos.
        texts.slice(0, 3).forEach((text, i) => {
          const panel = new Fitter({ x: 0.1, y: i / 3, w: 0.8, h: 1 / 3 }, ratio, measure);
          layers.push(...panel.stackDown([[panel.layer(`label-${i + 1}`, 'custom', text, { ...BODY, size: 0.03 }, look.badge)]], i / 3 + 0.04));
        });
      } else {
        // One photo after all: a caption around its focus, like caption-bottom.
        layers.push(
          ...place.copy(texts, (ts) => plainBlock('bottom', ts, BODY_POST, SHADOW), region, (ts) => fit.stackUp(rowsOf(fit, ts, BODY_POST, SHADOW), bottomOf(region)), { flip: true }),
        );
      }
      break;
    }
  }

  // Last check: a supporting text that still lies on a face or the product goes; the first text
  // (the hook) always stays, placed as well as the photo allows.
  const kept = content.focus?.length ? layers.filter((l, i) => i === 0 || !covers(textCoverage([l], content.focus!, ratio, measure))) : [...layers];
  const dropped = layers.length - kept.length + place.left;

  if (button) {
    kept.push(button.layer);
    for (const [i, x] of [button.layer.x - button.half - 0.07, button.layer.x + button.half + 0.07].entries()) {
      stickers.push({ id: `cta-arrow-${i + 1}`, shape: 'arrow-down', x: clamp(x, 0.05, 0.95), y: button.layer.y, size: 0.05, rotation: 0, color: '#FFFFFF', shadow: true });
    }
  }
  if (content.swipeArrow) {
    stickers.push({ id: 'swipe', shape: 'arrow-right', x: 0.92, y: 0.5, size: 0.07, rotation: 0, color: '#FFFFFF', shadow: true });
  }
  const out = kept.slice(0, 16);
  const coverage = content.focus?.length ? textCoverage(out, content.focus, ratio, measure) : null;
  const result: PostLayout = { layers: out, stickers, coverage, covered: coverage ? covers(coverage) : false, dropped };
  // The copy matters more than the button: when the button took the only spot that kept a face or
  // the product free, the slide goes without it (text on a worn shirt doesn't count for this).
  const onSubject = (c: TextCoverage) => c.head > COVER_LIMIT || c.product > COVER_LIMIT;
  if (button && coverage && onSubject(coverage)) {
    const bare = postLayers({ ...content, cta: undefined }, aspectRatio, palette, measure);
    if (bare.coverage && !onSubject(bare.coverage)) return bare;
  }
  return result;
}

/** How bad what text covers is: a face weighs heaviest, a large (worn) product least. */
const coverageCost = (c: TextCoverage) => 3 * c.head + c.product + 0.2 * c.largeProduct;

/** The slide's text and arrows, plus what they still cover (PostOverlayResult). */
export interface PostLayout extends PostOverlayResult {
  layers: TextLayer[];
  stickers: StickerLayer[];
}

/**
 * Places copy clear of faces and the product. With a measured focus, in this order:
 *   1. the first free spot around it at ≥ 85% of the text's size (both ends with `flip`);
 *   2. the same down to two thirds of its size;
 *   3. with fewer lines (the last ones go first, the first one always stays);
 *   4. no free spot at all: the fixed zone, or the top or the bottom of the region, whichever
 *      covers faces (weighed heaviest) and the product least.
 * Without a measurement: the fixed zone. Placed copy is kept free for the next block.
 */
class CopyPlacer {
  private readonly taken: Rect[] = [];
  /** Texts left out (the last lines) to keep faces and the product free. */
  left = 0;
  /** The first block of copy goes to the spot the image kept free; later blocks place as usual. */
  private spotUsed = false;

  constructor(
    private readonly focus: readonly FocusBox[],
    private readonly ratio: number,
    private readonly measure: MeasureEm,
    /** Where the image was composed with room for the text (`PostTextSpot`), if known. */
    private readonly spot: SpotArea | null = null,
  ) {}

  /** `ownPlace`: the block has its own fixed place (the corner label) and leaves the spot to the copy. */
  copy(texts: readonly string[], block: (texts: readonly string[]) => Block, region: Rect, fixed: (texts: readonly string[]) => TextLayer[], options: { flip?: boolean; ownPlace?: boolean } = {}): TextLayer[] {
    if (texts.length === 0) return [];
    const spot = this.spotUsed || options.ownPlace ? null : this.spot && within(this.spot, region);
    if (!options.ownPlace) this.spotUsed = true;
    const placed = this.focus.length
      ? (spot && this.inSpot(texts, block, spot)) ?? this.search(texts, block, region, fixed, options)
      : spot ? this.spotStack(texts, block, spot) : fixed(texts);
    for (const layer of placed) this.taken.push(pad(layerRect(layer, this.ratio, this.measure)));
    return placed;
  }

  /** The spot the photo was composed with, clear of the measured focus, at ≥ 85% size. */
  private inSpot(texts: readonly string[], block: (texts: readonly string[]) => Block, spot: SpotArea): TextLayer[] | null {
    return around(this.focus, fitTo(block(texts), spot), spot.area, this.ratio, this.measure, { minScale: MIN_SCALE, taken: this.taken });
  }

  /** No measurement: trust the composition and stack the copy in the spot. */
  private spotStack(texts: readonly string[], block: (texts: readonly string[]) => Block, spot: SpotArea): TextLayer[] {
    const fit = new Fitter(spot.area, this.ratio, this.measure);
    const rows = fitTo(block(texts), spot).build(fit, 1);
    return spot.from === 'top' ? fit.stackBetween(rows, spot.area.y, bottomOf(spot.area)) : fit.stackUp(rows, bottomOf(spot.area));
  }

  private search(texts: readonly string[], block: (texts: readonly string[]) => Block, region: Rect, fixed: (texts: readonly string[]) => TextLayer[], options: { flip?: boolean }): TextLayer[] {
    const tries: [readonly string[], number][] = [
      [texts, MIN_SCALE],
      [texts, LAST_SCALE],
      ...texts.slice(1).map((_, i): [readonly string[], number] => [texts.slice(0, texts.length - 1 - i), LAST_SCALE]),
    ];
    for (const [ts, minScale] of tries) {
      const found = around(this.focus, block(ts), region, this.ratio, this.measure, { ...options, minScale, taken: this.taken });
      if (found) {
        this.left += texts.length - ts.length;
        return found;
      }
    }
    const edges = (ts: readonly string[]) => {
      const fit = new Fitter(region, this.ratio, this.measure);
      const rows = block(ts).build(fit, 1);
      return [fit.stackDown(rows, region.y), fit.stackUp(rows, bottomOf(region))];
    };
    const candidates = [
      ...[fixed(texts), ...edges(texts)].map((layers) => ({ layers, left: 0 })),
      ...(texts.length > 1 ? edges(texts.slice(0, 1)).map((layers) => ({ layers, left: texts.length - 1 })) : []),
    ];
    const cost = (layers: readonly TextLayer[]) => coverageCost(textCoverage(layers, this.focus, this.ratio, this.measure));
    const best = candidates.reduce((a, b) => (cost(b.layers) < cost(a.layers) - 1e-9 ? b : a));
    this.left += best.left;
    return best.layers;
  }
}

/**
 * Where copy may go: below TikTok's top bar, above its caption zone (`postSafeZone`: the bottom
 * fifth of a 9:16 slide, the bottom tenth of a 3:4 one). A call to action takes the band just
 * above the caption zone.
 */
interface SafeZone {
  region: Rect;
  safeBottom: number;
  ctaTop: number;
}
const CTA_BAND = 0.1;
function safeZone(aspectRatio: string): SafeZone {
  const { top, bottom } = postSafeZone(aspectRatio);
  const safeBottom = 1 - bottom;
  return { region: { x: 0.05, y: top, w: 0.9, h: safeBottom - top }, safeBottom, ctaTop: safeBottom - CTA_BAND };
}
/** Left and right edge of the copy when the swipe arrow (x 0.92) is on the slide. */
const SWIPE_SIDES = { x: 0.08, w: 0.8 };

const BODY_POST: Font = { ...BODY, size: 0.034 };
const OUTLINE_FONT: Font = { ...HEADING, size: 0.042 };
/** The smaller line under a short outlined label ("Het probleem:" + why). */
const OUTLINE_SUB: Font = { ...BODY, size: 0.032 };
// A thin dark edge on top of the shadow keeps white captions readable on light photos.
const SHADOW: Fill & Pick<TextLayer, 'outline' | 'outlineWidth'> = { color: '#FFFFFF', background: null, shadow: true, outline: '#000000', outlineWidth: 0.06 };
const OUTLINE: Fill & Pick<TextLayer, 'outline' | 'outlineWidth'> = { color: '#FFFFFF', background: null, shadow: false, outline: '#000000', outlineWidth: 0.16 };
const YELLOW: Fill & Pick<TextLayer, 'outline' | 'outlineWidth'> = { color: '#FFE14D', background: null, shadow: false, outline: '#000000', outlineWidth: 0.14 };
const SIGN: Fill = { color: '#111827', background: '#FFFFFF' };

const bottomOf = (r: Rect) => r.y + r.h;
/** Trimmed, without a trailing arrow emoji (the slide has its own swipe arrow). */
const cleanText = (t: string) => t.replace(/\s*(?:➡️|➡|→|👉)\s*$/u, '').trim();
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** One block of plain lines that stays together. */
function plainBlock(from: Block['from'], texts: readonly string[], font: Font | readonly Font[], fill: Fill & Partial<TextLayer>): Block {
  const fontOf = (i: number): Font => fontAt(font, i);
  return {
    from,
    maxWidth: 0.88,
    // Narrower columns break a caption into one word per line.
    minWidth: 0.5,
    build: (fit, scale) => texts.map((text, i) => [fit.layer(`text-${i + 1}`, 'custom', text, { ...fontOf(i), size: fontOf(i).size * scale }, fill)]),
  };
}

/**
 * The block in the first free spot around the measured focus (and clear of copy already placed),
 * inside the region; with `flip`, the other end of the region is tried too. A spot where the text
 * would shrink below `minScale` of its size doesn't count (unreadable on a phone). Null = no focus
 * or no room.
 */
function around(
  focus: readonly FocusBox[],
  block: Block,
  region: Rect,
  ratio: number,
  measure: MeasureEm,
  options: { flip?: boolean; minScale?: number; taken?: readonly Rect[] } = {},
): TextLayer[] | null {
  const full = block.build(new Fitter(region, ratio, measure), 1).flat();
  if (!focus.length || full.length === 0) return null;
  const smallest = Math.min(...full.map((l) => l.size));
  const minScale = options.minScale ?? MIN_SCALE;
  const blocks = options.flip ? [block, { ...block, from: block.from === 'top' ? ('bottom' as const) : ('top' as const) }] : [block];
  // Both ends at each stage before a looser stage lets text onto the body or a worn product.
  for (const stage of postStages(focus)) {
    const obstacles = [...stage.map(pad), ...(options.taken ?? [])];
    for (const candidate of blocks) {
      const placed = placeBlock(candidate, obstacles, ratio, measure, region);
      if (placed && Math.min(...placed.layers.map((l) => l.size)) >= smallest * minScale - 1e-9) return placed.layers;
    }
  }
  return null;
}

/**
 * Ever looser sets of what copy keeps free, best first: the whole person (stacked parts merged),
 * every measured part, faces and the product (text may sit on the body or background), and last
 * faces and the product without a large one (text on a worn shirt, under the chin). Unlike carousel
 * slides, a post never puts text on a face or a normal-sized product: that's CopyPlacer's fallback.
 */
function postStages(focus: readonly FocusBox[]): Rect[][] {
  const kept = focus.filter((f) => coverageKind(f) !== null);
  const small = kept.filter((f) => coverageKind(f) !== 'largeProduct');
  const stages = [mergeColumns(focus), [...focus], kept, small];
  return stages.filter((stage, i) => i === 0 || JSON.stringify(stage) !== JSON.stringify(stages[i - 1]));
}

/** A text spot as a part of the copy region, and the end the copy starts from. */
interface SpotArea {
  area: Rect;
  from: Block['from'];
}

/**
 * The part of the region the image keeps free for each spot: the upper ~40% (`top`), the lower half
 * (`bottom`), below the face (`under-chin`, the face is asked for in the upper half), or the left or
 * right ~45% beside the person.
 */
function spotArea(spot: PostTextSpot, region: Rect): SpotArea {
  const bottom = bottomOf(region);
  const right = region.x + region.w;
  const rows = (y0: number, y1: number): Rect => ({ x: region.x, y: Math.max(region.y, y0), w: region.w, h: Math.max(0, Math.min(bottom, y1) - Math.max(region.y, y0)) });
  switch (spot) {
    case 'top':
      return { area: rows(region.y, 0.4), from: 'top' };
    case 'bottom':
      return { area: rows(0.5, bottom), from: 'bottom' };
    case 'under-chin':
      return { area: rows(0.42, bottom), from: 'top' };
    case 'left':
      return { area: { x: region.x, y: Math.max(region.y, 0.15), w: 0.5 - region.x, h: bottom - Math.max(region.y, 0.15) }, from: 'top' };
    case 'right':
      return { area: { x: 0.5, y: Math.max(region.y, 0.15), w: right - 0.5, h: bottom - Math.max(region.y, 0.15) }, from: 'top' };
  }
}

/** The spot cut to a layout's own region (ad benefits start lower, a corner label's caption too); null when they don't meet. */
function within(spot: SpotArea, region: Rect): SpotArea | null {
  const x = Math.max(spot.area.x, region.x);
  const y = Math.max(spot.area.y, region.y);
  const w = Math.min(spot.area.x + spot.area.w, region.x + region.w) - x;
  const h = Math.min(bottomOf(spot.area), bottomOf(region)) - y;
  return w >= 0.3 && h >= 0.08 ? { area: { x, y, w, h }, from: spot.from } : null;
}

/** A block narrowed to fit a spot (a side spot is under half the width) and starting from the spot's end. */
function fitTo(block: Block, spot: SpotArea): Block {
  return { ...block, from: spot.from, maxWidth: Math.min(block.maxWidth, spot.area.w), minWidth: Math.min(block.minWidth, spot.area.w * 0.85) };
}

const pad = (f: Rect): Rect => ({ x: f.x - CLEARANCE, y: f.y - CLEARANCE, w: f.w + 2 * CLEARANCE, h: f.h + 2 * CLEARANCE });
const fontAt = (font: Font | readonly Font[], i: number): Font => (Array.isArray(font) ? (font[i] ?? font[font.length - 1]!) : (font as Font));

/** The button may move up to here (its centre) when the product fills the band above the caption zone. */
const BUTTON_HIGHEST = 0.42;
const BUTTON_GAP = 0.015;

/**
 * Where the call to action goes, in this order: the band just above TikTok's caption zone, centred
 * or on a side, clear of everything measured (the old rule); then the band clear of the product and
 * faces only (it may sit on a body or background); then higher up, step by step, clear of the
 * product and faces. Without a free spot there is no button (never on the product or a face).
 */
function placeButton(text: string, focus: readonly FocusBox[], ratio: number, measure: MeasureEm, fill: Fill, zone: SafeZone): { layer: TextLayer; half: number; top: number } | null {
  const { ctaTop, safeBottom } = zone;
  const bar = new Fitter({ x: 0.15, y: ctaTop, w: 0.7, h: safeBottom - ctaTop }, ratio, measure);
  const [layer] = bar.stackBetween([[bar.layer('cta', 'cta', text, { ...HEADING, size: 0.036 }, fill)]], ctaTop + 0.01, safeBottom - 0.01, 'center');
  if (!layer) return null;
  const half = bar.width(layer) / 2;
  const h = bar.height(layer);
  const all = focus.map(pad);
  // Like the copy, the button may sit on a large (worn) product, never on a face or a normal-sized one.
  const essential = focus.filter((f) => { const kind = coverageKind(f); return kind === 'head' || kind === 'product'; }).map(pad);
  const xs = half < 0.3 ? [0.5, 0.05 + half + 0.06, 0.95 - half - 0.06] : [0.5];
  const band = layer.y;
  const higher: number[] = [];
  for (let y = band - 0.02; y >= BUTTON_HIGHEST; y -= 0.02) higher.push(y);
  // The arrows beside the button (0.07 out, 0.05 wide) count as part of it.
  const reach = half + 0.07 + 0.025;
  const clear = (boxes: readonly Rect[]) => (x: number, y: number) => !boxes.some((b) => overlaps({ x: x - reach, y: y - h / 2, w: 2 * reach, h }, b));
  const spot =
    xs.map((x) => [x, band] as const).find(([x, y]) => clear(all)(x, y)) ??
    xs.map((x) => [x, band] as const).find(([x, y]) => clear(essential)(x, y)) ??
    higher.flatMap((y) => xs.map((x) => [x, y] as const)).find(([x, y]) => clear(essential)(x, y));
  if (!spot) return null;
  layer.x = spot[0];
  layer.y = spot[1];
  return { layer, half, top: spot[1] - h / 2 };
}

/** Text placed around the focus first tries to keep this share of its size… */
const MIN_SCALE = 0.85;
/** …and, rather than covering a face or the product, shrinks down to this share. */
const LAST_SCALE = 0.67;

function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/** The corner label: the deal, else the price (and the old price), else the bundle or free shipping. */
function offerLabel(offer: PostSlideContent['offer']): string | null {
  if (!offer) return null;
  const price = offer.price?.trim();
  const was = offer.wasPrice?.trim();
  const parts = [offer.deal?.trim(), price && was ? `${price} (${was})` : price, offer.bundle?.trim()].filter((p): p is string => Boolean(p));
  const label = parts.length ? parts.join(' · ') : (offer.shipping?.trim() ?? '');
  return label ? label.slice(0, 120) : null;
}
