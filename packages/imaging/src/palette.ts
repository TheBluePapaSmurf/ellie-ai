import sharp from 'sharp';
import { colorDistance, rgbToHex, type Rgb } from '@ellie/core';

export interface PaletteColor {
  hex: string;
  /** Fraction of the product's (non-background) pixels. */
  share: number;
}

const MERGE_DISTANCE = 60;

/**
 * Dominant colours of a product photo, background excluded: exact values for the brand palette
 * (a language model guessing hex codes is unreliable). The background is the most common colour
 * along the image border; near-white and transparent pixels are ignored too.
 */
export async function extractPalette(data: Buffer, max = 6): Promise<PaletteColor[]> {
  const { data: pixels, info } = await sharp(data)
    .rotate()
    .resize({ width: 96, height: 96, fit: 'inside' })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  const at = (x: number, y: number): [Rgb, number] => {
    const i = (y * width + x) * 4;
    return [[pixels[i]!, pixels[i + 1]!, pixels[i + 2]!], pixels[i + 3]!];
  };

  const background = dominant(borderPixels(width, height).map(([x, y]) => at(x, y)[0]));
  const buckets = new Map<number, { sum: [number, number, number]; count: number }>();
  let total = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [rgb, alpha] = at(x, y);
      if (alpha < 128) continue;
      if (rgb[0] > 238 && rgb[1] > 238 && rgb[2] > 238) continue;
      if (background && colorDistance(rgb, background) < 45) continue;
      const key = ((rgb[0] >> 4) << 8) | ((rgb[1] >> 4) << 4) | (rgb[2] >> 4);
      const bucket = buckets.get(key) ?? { sum: [0, 0, 0], count: 0 };
      bucket.sum[0] += rgb[0];
      bucket.sum[1] += rgb[1];
      bucket.sum[2] += rgb[2];
      bucket.count++;
      buckets.set(key, bucket);
      total++;
    }
  }
  if (total === 0) return [];

  const clusters: { rgb: [number, number, number]; count: number }[] = [];
  for (const b of [...buckets.values()].sort((a, c) => c.count - a.count)) {
    const rgb: [number, number, number] = [b.sum[0] / b.count, b.sum[1] / b.count, b.sum[2] / b.count];
    const near = clusters.find((c) => colorDistance(c.rgb, rgb) < MERGE_DISTANCE);
    if (near) {
      const n = near.count + b.count;
      near.rgb = near.rgb.map((v, i) => (v * near.count + rgb[i]! * b.count) / n) as [number, number, number];
      near.count = n;
    } else {
      clusters.push({ rgb, count: b.count });
    }
  }
  return clusters
    .sort((a, b) => b.count - a.count)
    .map((c) => ({ hex: rgbToHex(c.rgb), share: Math.round((c.count / total) * 1000) / 1000 }))
    .filter((c) => c.share >= 0.02)
    .slice(0, max);
}

function borderPixels(width: number, height: number): [number, number][] {
  const points: [number, number][] = [];
  for (let x = 0; x < width; x++) points.push([x, 0], [x, height - 1]);
  for (let y = 1; y < height - 1; y++) points.push([0, y], [width - 1, y]);
  return points;
}

/** The most common colour of a set (coarse buckets), or null when the border is too mixed. */
function dominant(colors: Rgb[]): Rgb | null {
  const counts = new Map<number, { rgb: Rgb; count: number }>();
  for (const c of colors) {
    const key = ((c[0] >> 5) << 6) | ((c[1] >> 5) << 3) | (c[2] >> 5);
    const entry = counts.get(key) ?? { rgb: c, count: 0 };
    entry.count++;
    counts.set(key, entry);
  }
  const best = [...counts.values()].sort((a, b) => b.count - a.count)[0];
  return best && best.count / colors.length >= 0.4 ? best.rgb : null;
}
