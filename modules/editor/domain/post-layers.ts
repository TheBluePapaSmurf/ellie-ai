import { postSafeZone } from '@ellie/mod-prompt-library/contracts';
import { type BrandPalette, type FocusBox, type PostOverlayResult, type PostSlideContent, type PostTextSpot, type StickerLayer, type TextCoverage, type TextLayer } from '../contracts';
import { coverageKind, covers, layerRect, textCoverage } from './text-overlap';
import {
  CLEARANCE,
  Fitter,
  benefitIcon,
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
 *   caption-bottom   low (above the app's caption zone)
 *   caption-center   in the middle
 *   caption-outline  in the calmest free spot; a short label gets a smaller line under it
 *   top-outline      at the top; a second, smaller line under it
 *   yellow-caps      yellow capitals, lower middle (under the chin)
 *   two-boards       the words of the two signs, above the left and the right booth
 *   ad-benefits      benefits with icons on white bars, along the left side
 *   corner-label     the offer on a white bar top left, plus an optional caption
 *   collage-labels   one caption, or a white bar on each of the three photos
 *
 * The look is TikTok's own text tool, as creators use it (docs/research/daily-image-quality-plan.md,
 * phase 4): TikTok Sans in three styles, white with a thin dark edge (`WHITE`), TikTok yellow with an
 * edge (`YELLOW`) or black on a white bar (`BAR`), 3.5–4.5% of the height and at most ~70% of the
 * width. No panels and no buttons: the call to action is a short line with pointing emoji (👇👇) in
 * the copy's style, and a swipe arrow sits on the right edge where the template asks for one.
 * Nothing goes in TikTok's caption zone at the bottom. Where the worker measured the photo's focus
 * (faces, product), text goes around it and never on a face or the product: it shrinks, loses its
 * last lines, or picks the edge that covers them least (`CopyPlacer`); the call to action is left
 * out rather than put on them. The brand palette doesn't apply: creators' text never has one.
 */
export function postLayers(
  content: PostSlideContent,
  aspectRatio: string,
  _palette?: BrandPalette | null,
  measure: MeasureEm = estimateEm,
): PostLayout {
  const ratio = imageRatio(aspectRatio);
  const texts = content.texts.map(cleanText).filter(Boolean);
  // The call to action as creators write it: its words and two pointing emoji (instead of whatever
  // arrows or cart emoji the planner added: the words name the cart, and it has to fit one line).
  const ctaWords = content.cta?.replace(/\s*(?:👇|⬇️|⬇|↓|👉|➡️|➡|→|🛒)+\s*$/u, '').trim();
  const cta = ctaWords ? `${ctaWords} ${CTA_ARROWS}` : null;
  // With a swipe arrow, the copy keeps the right edge free for it (and stays centred).
  const zone = safeZone(aspectRatio);
  const sides = content.swipeArrow ? SWIPE_SIDES : zone.region;
  // The call to action picks its line first (never on the product or a face; no free spot = none,
  // the caption names the shopping cart anyway); the copy stays above it.
  const ctaLayer = cta ? placeCta(cta, content.focus ?? [], zone, sides, ratio, measure) : null;
  const copyBottom = ctaLayer ? Math.min(zone.ctaTop, ctaLayer.top - CTA_GAP) : zone.safeBottom;
  const region: Rect = { ...zone.region, x: sides.x, w: sides.w, h: copyBottom - zone.region.y };
  // The fixed places (no measurement) use a centred column of at most MAX_WIDTH; the search around
  // the focus may use the whole region (each block is at most MAX_WIDTH wide).
  const fit = new Fitter({ ...region, x: sides.x + (sides.w - MAX_WIDTH) / 2, w: MAX_WIDTH }, ratio, measure);
  const place = new CopyPlacer(content.focus ?? [], ratio, measure, content.spot ? spotArea(content.spot, region) : null);
  const layers: TextLayer[] = [];
  const stickers: StickerLayer[] = [];
  const rowsOf = (f: Fitter, ts: readonly string[], font: Font | readonly Font[], fill: Fill & Partial<TextLayer>) =>
    ts.map((t, i) => [f.layer(`text-${i + 1}`, 'custom', t, fontAt(font, i), fill)]);

  switch (content.layout) {
    case 'caption-bottom':
      layers.push(
        ...place.copy(texts, (ts) => plainBlock('bottom', ts, COPY_FONTS, WHITE), region, (ts) => fit.stackUp(rowsOf(fit, ts, COPY_FONTS, WHITE), bottomOf(region)), { flip: true }),
      );
      break;
    case 'caption-center': {
      // In the middle, unless that's where the face or the product is: then the first free spot around it.
      const middle = (ts: readonly string[]) => {
        const rows = rowsOf(fit, ts, COPY_FONTS, WHITE);
        const h = fit.total(rows);
        return fit.stackDown(rows, Math.min(0.5 - h / 2, bottomOf(region) - h));
      };
      layers.push(...place.copy(texts, (ts) => plainBlock('top', ts, COPY_FONTS, WHITE), region, middle));
      break;
    }
    case 'caption-outline': {
      // A short label with a line under it ("Het probleem:" + why): the explanation is smaller.
      const labelled = texts.length > 1 && texts[0]!.split(/\s+/).length <= 3;
      const fonts = labelled ? [COPY, SUB] : [COPY];
      layers.push(...place.copy(texts, (ts) => plainBlock('top', ts, fonts, WHITE), region, (ts) => fit.stackDown(rowsOf(fit, ts, fonts, WHITE), region.y), { flip: true }));
      break;
    }
    case 'top-outline': {
      // At the top, unless a face is there (a close selfie): then the first free spot, often under the chin.
      const build = (f: Fitter, ts: readonly string[], scale: number) => [
        ...(ts[0] ? [[f.layer('text-1', 'headline', ts[0], { ...HOOK, size: HOOK.size * scale }, WHITE)]] : []),
        ...(ts[1] ? [[f.layer('text-2', 'custom', ts[1], { ...SUB, size: SUB.size * scale }, WHITE)]] : []),
      ];
      const block = (ts: readonly string[]): Block => ({ from: 'top', maxWidth: MAX_WIDTH, minWidth: MIN_WIDTH, build: (f, s) => build(f, ts, s) });
      layers.push(...place.copy(texts.slice(0, 2), block, region, (ts) => fit.stackDown(build(fit, ts, 1), region.y), { flip: true }));
      break;
    }
    case 'yellow-caps': {
      const capsRegion: Rect = { ...region, x: 0.1, w: 0.8 };
      const caps = new Fitter(capsRegion, ratio, measure);
      const build = (f: Fitter, ts: readonly string[], scale: number) =>
        ts.map((t, i) => [f.layer(`text-${i + 1}`, 'headline', t.toLocaleUpperCase(), { ...CAPS, size: CAPS.size * scale }, YELLOW)]);
      // Capitals run wider than the 70% of normal copy.
      const block = (ts: readonly string[]): Block => ({ from: 'bottom', maxWidth: 0.8, minWidth: MIN_WIDTH, build: (f, s) => build(f, ts, s) });
      // Lower middle without a measurement (the face is asked for in the upper half); with one, the free spot nearest to it.
      layers.push(...place.copy(texts, block, capsRegion, (ts) => caps.stackBetween(build(caps, ts, 1), 0.44, bottomOf(region), 'center'), { flip: true }));
      break;
    }
    case 'two-boards': {
      // The sign texts above each booth: left = the bad choice, right = this product.
      texts.slice(0, 2).forEach((text, i) => {
        const side = new Fitter({ x: i === 0 ? 0.05 : 0.53, y: region.y, w: 0.42, h: 0.3 }, ratio, measure);
        layers.push(...side.stackBetween([[side.layer(`board-${i + 1}`, 'headline', text, { ...HOOK, size: 0.036 }, SIGN)]], 0.07, 0.2, 'center'));
      });
      break;
    }
    case 'ad-benefits': {
      const benefit = (f: Fitter, t: string, i: number, size: number) =>
        f.layer(`benefit-${i + 1}`, 'custom', t, { ...LABEL, size }, BAR, { align: 'left', icon: { name: benefitIcon(content.icons?.[i] ?? 'check'), position: 'before' } });
      // Beside (or above) the product where it was measured; else the calm left side the image keeps free.
      // Narrower panels wrap every benefit over three lines. Fewer benefits rather than one on the product.
      const block = (ts: readonly string[]): Block => ({ from: 'top', maxWidth: MAX_WIDTH, minWidth: 0.42, build: (f, scale) => ts.map((t, i) => [benefit(f, t, i, LABEL.size * scale)]) });
      const column = new Fitter({ x: region.x, y: region.y, w: MAX_WIDTH, h: region.h }, ratio, measure);
      // From the top: product shots keep the product in the middle and lower half.
      const fixed = (ts: readonly string[]) => column.stackDown(ts.map((t, i) => [benefit(column, t, i, LABEL.size)]), region.y + 0.04);
      layers.push(...place.copy(texts, block, { ...region, y: 0.16, h: bottomOf(region) - 0.16 }, fixed));
      break;
    }
    case 'corner-label': {
      const label = offerLabel(content.offer);
      if (label) {
        const corner = new Fitter({ x: 0.05, y: region.y, w: 0.6, h: 0.2 }, ratio, measure);
        const offer = (f: Fitter, scale: number) => [[f.layer('offer', 'deal', label, { ...HOOK, size: 0.038 * scale }, BAR, { align: 'left' })]];
        const block: Block = { from: 'top', maxWidth: 0.6, minWidth: 0.3, build: (f, s) => offer(f, s) };
        layers.push(...place.copy([label], () => block, region, () => corner.stackDown(offer(corner, 1), region.y), { ownPlace: true }));
      }
      if (texts.length) {
        const below = { ...region, y: 0.2, h: bottomOf(region) - 0.2 };
        layers.push(...place.copy(texts, (ts) => plainBlock('bottom', ts, COPY_FONTS, WHITE), below, (ts) => fit.stackUp(rowsOf(fit, ts, COPY_FONTS, WHITE), bottomOf(region)), { flip: true }));
      }
      break;
    }
    case 'collage-labels': {
      if (texts.length >= 3) {
        // A label at the top of each of the three stacked photos.
        texts.slice(0, 3).forEach((text, i) => {
          const panel = new Fitter({ x: 0.1, y: i / 3, w: 0.8, h: 1 / 3 }, ratio, measure);
          layers.push(...panel.stackDown([[panel.layer(`label-${i + 1}`, 'custom', text, LABEL, BAR)]], i / 3 + 0.04));
        });
      } else {
        // One photo after all: a caption around its focus, like caption-bottom.
        layers.push(
          ...place.copy(texts, (ts) => plainBlock('bottom', ts, COPY_FONTS, WHITE), region, (ts) => fit.stackUp(rowsOf(fit, ts, COPY_FONTS, WHITE), bottomOf(region)), { flip: true }),
        );
      }
      break;
    }
  }


  // Last check: a supporting text that still lies on a face or the product goes; the first text
  // (the hook) always stays, placed as well as the photo allows.
  const all = [...layers, ...(ctaLayer ? [ctaLayer.layer] : [])];
  const kept = content.focus?.length ? all.filter((l, i) => i === 0 || !covers(textCoverage([l], content.focus!, ratio, measure))) : all;
  const dropped = all.length - kept.length + place.left;

  if (content.swipeArrow) {
    stickers.push({ id: 'swipe', shape: 'arrow-right', x: 0.92, y: 0.5, size: 0.07, rotation: 0, color: '#FFFFFF', shadow: true });
  }
  const out = kept.slice(0, 16);
  const coverage = content.focus?.length ? textCoverage(out, content.focus, ratio, measure) : null;
  return { layers: out, stickers, coverage, covered: coverage ? covers(coverage) : false, dropped };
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
 *   4. no free spot at all: the fixed zone, or the top or the bottom of the region (at full or two
 *      thirds of its size), whichever covers faces (weighed heaviest) and the product least.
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
    // At full size and at the smallest readable size (smaller text covers less).
    const edges = (ts: readonly string[]) => {
      const fit = new Fitter(region, this.ratio, this.measure);
      return [1, LAST_SCALE].flatMap((scale) => {
        const rows = block(ts).build(fit, scale);
        return [fit.stackDown(rows, region.y), fit.stackUp(rows, bottomOf(region))];
      });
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

/** TikTok Sans, sized like creators' text: 3.5–4.5% of the image height. */
const HOOK: Font = { font: 'tiktok', weight: 700, size: 0.045 };
const COPY: Font = { font: 'tiktok', weight: 700, size: 0.042 };
/** The small second line under the hook or a short label ("Het probleem:" + why), and the call to action. */
const SUB: Font = { font: 'tiktok', weight: 600, size: 0.035 };
const CAPS: Font = { font: 'tiktok', weight: 800, size: 0.05 };
/** Benefits, the offer label and collage labels on white bars. */
const LABEL: Font = { font: 'tiktok', weight: 600, size: 0.032 };
/** Caption-style copy: the first line full size, a second one smaller. */
const COPY_FONTS: readonly Font[] = [COPY, SUB];
/** Copy stays within ~70% of the width, like text placed in TikTok's editor. */
const MAX_WIDTH = 0.72;
const MIN_WIDTH = 0.45;
/** The three TikTok text styles: white with a thin dark edge, TikTok yellow with an edge, black on a white bar. */
const WHITE: Fill & Pick<TextLayer, 'outline' | 'outlineWidth'> = { color: '#FFFFFF', background: null, shadow: false, outline: '#000000', outlineWidth: 0.1 };
const YELLOW: Fill & Pick<TextLayer, 'outline' | 'outlineWidth'> = { color: '#FCE14B', background: null, shadow: false, outline: '#000000', outlineWidth: 0.1 };
const BAR: Fill = { color: '#000000', background: '#FFFFFF' };
const SIGN: Fill = { color: '#111827', background: '#FFFFFF' };
/** Creators point at the shopping cart with emoji, not a button. */
const CTA_ARROWS = '👇👇';

const bottomOf = (r: Rect) => r.y + r.h;
/** Trimmed, without a trailing arrow emoji (the slide has its own swipe arrow). */
const cleanText = (t: string) => t.replace(/\s*(?:➡️|➡|→|👉)\s*$/u, '').trim();

/** One block of plain lines that stays together. */
function plainBlock(from: Block['from'], texts: readonly string[], font: Font | readonly Font[], fill: Fill & Partial<TextLayer>): Block {
  const fontOf = (i: number): Font => fontAt(font, i);
  return {
    from,
    maxWidth: MAX_WIDTH,
    // Narrower columns break a caption into one word per line.
    minWidth: MIN_WIDTH,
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

/** The call to action may move up to here (its top) when the product fills the band above the caption zone. */
const CTA_HIGHEST = 0.4;
const CTA_GAP = 0.015;

/**
 * The call to action, one line of plain text (`SUB` in `WHITE`) with pointing emoji. Without a
 * measurement: centred in the band just above TikTok's caption zone. With one: the lowest free spot
 * between `CTA_HIGHEST` and the caption zone, clear of faces and the product (it may sit on a body,
 * the background or a worn product, like the copy); none = no call to action.
 */
function placeCta(text: string, focus: readonly FocusBox[], zone: SafeZone, sides: { x: number; w: number }, ratio: number, measure: MeasureEm): { layer: TextLayer; top: number } | null {
  const band = new Fitter({ x: sides.x, y: zone.ctaTop, w: sides.w, h: zone.safeBottom - zone.ctaTop }, ratio, measure);
  const line = (f: Fitter, scale: number) => [[f.layer('cta', 'cta', text, { ...SUB, size: SUB.size * scale }, WHITE)]];
  const top = (layer: TextLayer) => layer.y - band.height(layer) / 2;
  if (!focus.length) {
    const [layer] = band.stackBetween(line(band, 1), zone.ctaTop, zone.safeBottom, 'center');
    return layer ? { layer, top: top(layer) } : null;
  }
  const area: Rect = { x: sides.x, y: CTA_HIGHEST, w: sides.w, h: zone.safeBottom - CTA_HIGHEST };
  // One short line: it may use the whole width rather than wrap its emoji onto a line of their own.
  const block: Block = { from: 'bottom', maxWidth: sides.w, minWidth: MIN_WIDTH, build: (f, s) => line(f, s) };
  const [layer] = around(focus, block, area, ratio, measure, { minScale: MIN_SCALE }) ?? [];
  return layer ? { layer, top: top(layer) } : null;
}

/** Text placed around the focus first tries to keep this share of its size… */
const MIN_SCALE = 0.85;
/** …and, rather than covering a face or the product, shrinks down to this share. */
const LAST_SCALE = 0.67;

/** The corner label: the deal, else the price (and the old price), else the bundle or free shipping. */
function offerLabel(offer: PostSlideContent['offer']): string | null {
  if (!offer) return null;
  const price = offer.price?.trim();
  const was = offer.wasPrice?.trim();
  const parts = [offer.deal?.trim(), price && was ? `${price} (${was})` : price, offer.bundle?.trim()].filter((p): p is string => Boolean(p));
  const label = parts.length ? parts.join(' · ') : (offer.shipping?.trim() ?? '');
  return label ? label.slice(0, 120) : null;
}
