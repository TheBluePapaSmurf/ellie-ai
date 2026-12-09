import { postSafeZone } from '@ellie/mod-prompt-library/contracts';
import type { BrandPalette, FocusBox, PostSlideContent, StickerLayer, TextLayer } from '../contracts';
import {
  BODY,
  CLEARANCE,
  Fitter,
  HEADING,
  benefitIcon,
  colours,
  estimateEm,
  focusStages,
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
 * Where the worker measured the photo's focus (faces, product), free-placed text goes around it.
 */
export function postLayers(
  content: PostSlideContent,
  aspectRatio: string,
  palette?: BrandPalette | null,
  measure: MeasureEm = estimateEm,
): { layers: TextLayer[]; stickers: StickerLayer[] } {
  const ratio = imageRatio(aspectRatio);
  const look = colours(palette);
  const texts = content.texts.map(cleanText).filter(Boolean);
  // The button has its own arrows: a pointing emoji in its text only wraps onto a line of its own.
  const cta = content.cta?.replace(/\s*(?:👇|⬇️|⬇|↓|👉|➡️|➡|→)+\s*$/u, '').trim();
  // With a call to action, the copy stays above it.
  // With a swipe arrow, the copy keeps the right edge free for it (and stays centred).
  const zone = safeZone(aspectRatio);
  const sides = content.swipeArrow ? SWIPE_SIDES : zone.region;
  // The button picks its spot first (never on the product or a face); the copy stays above it.
  const button = cta ? placeButton(cta, content.focus ?? [], ratio, measure, look.button, zone) : null;
  const copyBottom = button ? Math.min(zone.ctaTop, button.top - BUTTON_GAP) : zone.safeBottom;
  const region: Rect = { ...zone.region, x: sides.x, w: sides.w, h: copyBottom - zone.region.y };
  const fit = new Fitter(region, ratio, measure);
  const layers: TextLayer[] = [];
  const stickers: StickerLayer[] = [];

  switch (content.layout) {
    case 'caption-bottom':
      layers.push(...around(content, plainBlock('bottom', texts, BODY_POST, SHADOW), region, ratio, measure, { flip: true }) ?? fit.stackUp(texts.map((t, i) => fit.layer(`text-${i + 1}`, 'custom', t, BODY_POST, SHADOW)), bottomOf(region)));
      break;
    case 'caption-center': {
      // In the middle, unless that's where the face or the product is: then the first free spot around it.
      const placed = around(content, plainBlock('top', texts, { ...BODY_POST, size: 0.04 }, SHADOW), region, ratio, measure);
      if (placed) {
        layers.push(...placed);
        break;
      }
      const rows = texts.map((t, i) => [fit.layer(`text-${i + 1}`, 'custom', t, { ...BODY_POST, size: 0.04 }, SHADOW)]);
      const h = fit.total(rows);
      layers.push(...fit.stackDown(rows, Math.min(0.5 - h / 2, bottomOf(region) - h)));
      break;
    }
    case 'caption-outline': {
      // A short label with a line under it ("Het probleem:" + why): the explanation is smaller.
      const labelled = texts.length > 1 && texts[0]!.split(/\s+/).length <= 3;
      const fonts = labelled ? [OUTLINE_FONT, OUTLINE_SUB] : [OUTLINE_FONT];
      const fontAt = (i: number) => fonts[i] ?? fonts[fonts.length - 1]!;
      layers.push(...around(content, plainBlock('top', texts, fonts, OUTLINE), region, ratio, measure, { flip: true }) ?? fit.stackDown(texts.map((t, i) => fit.layer(`text-${i + 1}`, 'custom', t, fontAt(i), OUTLINE)), region.y));
      break;
    }
    case 'top-outline': {
      const [first, second] = texts;
      const rows = [
        ...(first ? [fit.layer('text-1', 'headline', first, { ...HEADING, size: 0.048 }, OUTLINE)] : []),
        ...(second ? [fit.layer('text-2', 'custom', second, { ...BODY, size: 0.032 }, OUTLINE)] : []),
      ];
      layers.push(...fit.stackDown(rows, region.y));
      break;
    }
    case 'yellow-caps': {
      const caps = new Fitter({ ...region, x: 0.07, w: 0.86 }, ratio, measure);
      const rows = texts.map((t, i) => [caps.layer(`text-${i + 1}`, 'headline', t.toLocaleUpperCase(), { font: 'display', weight: 800, size: 0.068 }, YELLOW)]);
      // Lower middle: the face is in the upper half.
      layers.push(...caps.stackBetween(rows, 0.44, bottomOf(region), 'center'));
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
      // Narrower panels wrap every benefit over three lines.
      const block: Block = { from: 'top', maxWidth: 0.7, minWidth: 0.42, build: (f, scale) => texts.map((t, i) => [benefit(f, t, i, 0.03 * scale)]) };
      const placed = around(content, block, { ...region, y: 0.16, h: bottomOf(region) - 0.16 }, ratio, measure);
      if (placed) {
        layers.push(...placed);
      } else {
        const column = new Fitter({ x: region.x, y: region.y, w: 0.7, h: region.h }, ratio, measure);
        // From the top: product shots keep the product in the middle and lower half.
        layers.push(...column.stackDown(texts.map((t, i) => [benefit(column, t, i, 0.03)]), region.y + 0.04));
      }
      break;
    }
    case 'corner-label': {
      const label = offerLabel(content.offer);
      if (label) {
        const corner = new Fitter({ x: 0.05, y: region.y, w: 0.6, h: 0.2 }, ratio, measure);
        layers.push(...corner.stackDown([[corner.layer('offer', 'deal', label, { ...HEADING, size: 0.042 }, look.deal, { align: 'left' })]], region.y));
      }
      if (texts.length) {
        layers.push(...(around(content, plainBlock('bottom', texts, BODY_POST, SHADOW), { ...region, y: 0.2, h: bottomOf(region) - 0.2 }, ratio, measure, { flip: true }) ?? fit.stackUp(texts.map((t, i) => fit.layer(`text-${i + 1}`, 'custom', t, BODY_POST, SHADOW)), bottomOf(region))));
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
        layers.push(...(around(content, plainBlock('bottom', texts, BODY_POST, SHADOW), region, ratio, measure, { flip: true }) ?? fit.stackUp(texts.map((t, i) => fit.layer(`text-${i + 1}`, 'custom', t, BODY_POST, SHADOW)), bottomOf(region))));
      }
      break;
    }
  }

  if (button) {
    layers.push(button.layer);
    for (const [i, x] of [button.layer.x - button.half - 0.07, button.layer.x + button.half + 0.07].entries()) {
      stickers.push({ id: `cta-arrow-${i + 1}`, shape: 'arrow-down', x: clamp(x, 0.05, 0.95), y: button.layer.y, size: 0.05, rotation: 0, color: '#FFFFFF', shadow: true });
    }
  }
  if (content.swipeArrow) {
    stickers.push({ id: 'swipe', shape: 'arrow-right', x: 0.92, y: 0.5, size: 0.07, rotation: 0, color: '#FFFFFF', shadow: true });
  }
  return { layers: layers.slice(0, 16), stickers };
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
  const fontOf = (i: number): Font => (Array.isArray(font) ? (font[i] ?? font[font.length - 1]!) : (font as Font));
  return {
    from,
    maxWidth: 0.88,
    // Narrower columns break a caption into one word per line.
    minWidth: 0.5,
    build: (fit, scale) => texts.map((text, i) => [fit.layer(`text-${i + 1}`, 'custom', text, { ...fontOf(i), size: fontOf(i).size * scale }, fill)]),
  };
}

/**
 * The block in the first free spot around the measured focus, inside the region; with `flip`, the
 * other end of the region is tried too. A spot where the text would shrink below 85% of
 * its size doesn't count (unreadable on a phone). Null = no focus or no room.
 */
function around(content: PostSlideContent, block: Block, region: Rect, ratio: number, measure: MeasureEm, options: { flip?: boolean } = {}): TextLayer[] | null {
  const full = block.build(new Fitter(region, ratio, measure), 1).flat();
  if (!content.focus?.length || full.length === 0) return null;
  const smallest = Math.min(...full.map((l) => l.size));
  const blocks = options.flip ? [block, { ...block, from: block.from === 'top' ? ('bottom' as const) : ('top' as const) }] : [block];
  // Both ends at each stage before a looser stage lets text onto the product.
  for (const stage of focusStages(content.focus)) {
    const obstacles = stage.map((f) => ({ x: f.x - CLEARANCE, y: f.y - CLEARANCE, w: f.w + 2 * CLEARANCE, h: f.h + 2 * CLEARANCE }));
    for (const candidate of blocks) {
      const placed = placeBlock(candidate, obstacles, ratio, measure, region);
      if (placed && Math.min(...placed.layers.map((l) => l.size)) >= smallest * MIN_SCALE) return placed.layers;
    }
  }
  return null;
}

/** Parts the call to action may never cover: the product and faces (and a close-up inset). */
const BUTTON_KEEPS_CLEAR = new Set(['product', 'head', 'inset']);
/** The button may move up to here (its centre) when the product fills the band above the caption zone. */
const BUTTON_HIGHEST = 0.42;
const BUTTON_GAP = 0.015;

/**
 * Where the call to action goes, in this order: the band just above TikTok's caption zone, centred
 * or on a side, clear of everything measured (the old rule); then the band clear of the product and
 * faces only (it may sit on a body or background); then higher up, step by step, clear of the
 * product and faces. Without a free spot it stays centred in the band.
 */
function placeButton(text: string, focus: readonly FocusBox[], ratio: number, measure: MeasureEm, fill: Fill, zone: SafeZone): { layer: TextLayer; half: number; top: number } | null {
  const { ctaTop, safeBottom } = zone;
  const bar = new Fitter({ x: 0.15, y: ctaTop, w: 0.7, h: safeBottom - ctaTop }, ratio, measure);
  const [layer] = bar.stackBetween([[bar.layer('cta', 'cta', text, { ...HEADING, size: 0.036 }, fill)]], ctaTop + 0.01, safeBottom - 0.01, 'center');
  if (!layer) return null;
  const half = bar.width(layer) / 2;
  const h = bar.height(layer);
  const pad = (f: Rect): Rect => ({ x: f.x - CLEARANCE, y: f.y - CLEARANCE, w: f.w + 2 * CLEARANCE, h: f.h + 2 * CLEARANCE });
  const all = focus.map(pad);
  const essential = focus.filter((f) => BUTTON_KEEPS_CLEAR.has(f.label ?? '')).map(pad);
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
    higher.flatMap((y) => xs.map((x) => [x, y] as const)).find(([x, y]) => clear(essential)(x, y)) ??
    ([0.5, band] as const);
  layer.x = spot[0];
  layer.y = spot[1];
  return { layer, half, top: spot[1] - h / 2 };
}

/** Text placed around the focus never shrinks below this share of its size. */
const MIN_SCALE = 0.85;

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
