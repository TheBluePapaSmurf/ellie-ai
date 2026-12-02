import { BrandStyle } from '@ellie/mod-prompt-engine/contracts';

/** A measured colour and how much of the product it covers (0–1). */
export interface MeasuredColor {
  hex: string;
  share: number;
}

/** The stored JSON as a valid house style, or null (missing or from an older shape). */
export function readBrandStyle(raw: unknown): BrandStyle | null {
  const parsed = BrandStyle.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export const brandColors = (style: BrandStyle | null): string[] | null =>
  style ? [style.palette.primary, style.palette.secondary, style.palette.accent, style.palette.text, style.palette.background] : null;

/**
 * Combines the palettes of several product photos into one, most important first: the cover photo
 * counts double, and the same colour seen on several photos adds up.
 */
export function combinePalettes(palettes: readonly MeasuredColor[][], max = 6): MeasuredColor[] {
  const scores = new Map<string, number>();
  palettes.forEach((palette, i) => {
    for (const color of palette) scores.set(color.hex, (scores.get(color.hex) ?? 0) + color.share * (i === 0 ? 2 : 1));
  });
  const total = [...scores.values()].reduce((a, b) => a + b, 0) || 1;
  return [...scores.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, max)
    .map(([hex, score]) => ({ hex, share: Math.round((score / total) * 1000) / 1000 }));
}
