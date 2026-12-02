import type { FrameRect, SafeAreaData, TextRole, TypographyData } from '@ellie/mod-prompt-library/contracts';
import { readableOn } from '@ellie/core';
import type { BrandPalette, TextLayer } from '../contracts';

export interface TypographyStyle {
  key: string;
  data: TypographyData;
}

/** Vertical anchor (fraction of the safe area height) per typography position. */
const ANCHOR: Record<TypographyData['position'], number> = {
  top: 0.06,
  'upper-third': 0.16,
  center: 0.42,
  'lower-safe': 0.9,
};

const FALLBACK_SAFE: FrameRect = { x: 0.06, y: 0.08, w: 0.88, h: 0.8 };

/**
 * Brand colours per text role: the headline sits on a panel in the brand's background colour,
 * the price in the accent colour, the CTA in the brand colour; text is black or white by contrast
 * (the headline uses the brand text colour, which is readable on the brand background).
 */
function brandColors(role: TextRole, palette: BrandPalette): { color: string; background: string } {
  if (role === 'headline') return { color: palette.text, background: palette.background };
  const background = role === 'price' ? palette.accent : palette.primary;
  return { color: readableOn(background), background };
}

/**
 * Initial text layers for "overlay" generations and for new edits: one layer per provided text,
 * styled by the typography presets (colours from the house style when there is one) and placed
 * inside the platform safe area.
 */
export function defaultLayers(
  content: Partial<Record<Exclude<TextRole, never>, string>>,
  styles: readonly TypographyStyle[],
  safeArea: SafeAreaData | null,
  palette?: BrandPalette | null,
): TextLayer[] {
  const area = safeArea?.safeArea ?? FALLBACK_SAFE;
  const layers: TextLayer[] = [];
  for (const role of ['headline', 'price', 'cta'] as const) {
    const text = content[role]?.trim();
    if (!text) continue;
    const style = styles.find((s) => s.data.role === role)?.data;
    const overlay = style?.overlay;
    const brand = palette ? brandColors(role, palette) : null;
    layers.push({
      id: role,
      text,
      role,
      x: area.x + area.w / 2,
      y: area.y + area.h * ANCHOR[style?.position ?? 'upper-third'],
      width: Math.min(0.9, area.w * 0.95),
      font: overlay?.fontFamily === 'Bricolage Grotesque' ? 'display' : 'sans',
      weight: normalizeWeight(overlay?.fontWeight ?? 700),
      size: overlay?.sizeRatio ?? 0.05,
      color: brand?.color ?? overlay?.color ?? '#FFFFFF',
      background: brand ? brand.background : (overlay?.background ?? null),
      align: 'center',
    });
  }
  return layers;
}

function normalizeWeight(weight: number): TextLayer['weight'] {
  const allowed = [400, 500, 600, 700, 800] as const;
  return allowed.reduce((best, w) => (Math.abs(w - weight) < Math.abs(best - weight) ? w : best), 700);
}

/** Greedy word wrap with a pluggable measure function (canvas on the server, tests in memory). */
export function wrapText(text: string, maxWidth: number, measure: (s: string) => number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const candidate = line ? `${line} ${word}` : word;
      if (line && measure(candidate) > maxWidth) {
        lines.push(line);
        line = word;
      } else {
        line = candidate;
      }
    }
    lines.push(line);
  }
  return lines;
}
