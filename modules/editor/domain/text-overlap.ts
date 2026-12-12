import { COVER_LIMIT, LARGE_COVER_LIMIT, LARGE_FOCUS, type FocusBox, type TextCoverage, type TextLayer } from '../contracts';
import { CANVAS, Fitter, type MeasureEm, type Rect } from './carousel-layers';

/** Which coverage a measured part counts toward; null = text may cover it. */
export function coverageKind(box: FocusBox): keyof TextCoverage | null {
  if (box.label === 'head') return 'head';
  if (box.label === 'product' || box.label === 'inset') return box.w * box.h > LARGE_FOCUS ? 'largeProduct' : 'product';
  return null;
}

/** The box a laid-out text layer takes on the image (its wrapped lines, padding included). */
export function layerRect(layer: TextLayer, ratio: number, measure: MeasureEm): Rect {
  const fit = new Fitter(CANVAS, ratio, measure);
  const w = fit.width(layer);
  const h = fit.height(layer);
  return { x: layer.x - w / 2, y: layer.y - h / 2, w, h };
}

/**
 * How much of the photo's faces and product the overlay text covers (`TextCoverage`, contracts):
 * the measure behind the post layout's rules (text never on a face or the product) and behind
 * `pnpm posts:overlap`. Other parts ('other', unlabelled) don't count: text may sit on them.
 */
export function textCoverage(layers: readonly TextLayer[], focus: readonly FocusBox[], ratio: number, measure: MeasureEm): TextCoverage {
  const rects = layers.map((l) => layerRect(l, ratio, measure));
  const out: TextCoverage = { head: 0, product: 0, largeProduct: 0 };
  for (const box of focus) {
    const kind = coverageKind(box);
    if (!kind || box.w <= 0 || box.h <= 0) continue;
    out[kind] = Math.max(out[kind], coveredShare(rects, box));
  }
  return out;
}

/** True when the text covers a face or the product by more than allowed (`COVER_LIMIT`; `LARGE_COVER_LIMIT` for a large product). */
export function covers(coverage: TextCoverage): boolean {
  return coverage.head > COVER_LIMIT || coverage.product > COVER_LIMIT || coverage.largeProduct > LARGE_COVER_LIMIT;
}

/**
 * Share of `box` under the text rects. Text boxes hardly ever overlap each other, so the sum of
 * the intersections is close enough (capped at 1).
 */
function coveredShare(rects: readonly Rect[], box: Rect): number {
  const area = box.w * box.h;
  const covered = rects.reduce((sum, r) => sum + intersection(r, box), 0);
  return Math.min(1, covered / area);
}

function intersection(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}
