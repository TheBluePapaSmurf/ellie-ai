import type { FrameRect, SafeAreaData, TextRole, TypographyData } from '@ellie/mod-prompt-library/contracts';
import { readableOn } from '@ellie/core';
import type { BrandPalette, OverlayContent, TextLayer } from '../contracts';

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

/** Without a house style a deal badge is a classic sale red. */
const DEAL_RED = '#E11D48';

/**
 * Initial text layers for "overlay" generations and for new edits: one layer per provided text,
 * styled by the typography presets (colours from the house style when there is one) and placed
 * inside the platform safe area. Offer texts stack above the price: deal badge, then the old
 * price (smaller, crossed out), then the price.
 */
export function defaultLayers(
  content: OverlayContent,
  styles: readonly TypographyStyle[],
  safeArea: SafeAreaData | null,
  palette?: BrandPalette | null,
): TextLayer[] {
  const area = safeArea?.safeArea ?? FALLBACK_SAFE;
  const layers: TextLayer[] = [];
  const base = (role: TextRole) => {
    const style = styles.find((s) => s.data.role === role)?.data;
    const overlay = style?.overlay;
    const brand = palette ? brandColors(role, palette) : null;
    return {
      y: area.y + area.h * ANCHOR[style?.position ?? 'upper-third'],
      font: (overlay?.fontFamily === 'Bricolage Grotesque' ? 'display' : 'sans') as TextLayer['font'],
      weight: normalizeWeight(overlay?.fontWeight ?? 700),
      size: overlay?.sizeRatio ?? 0.05,
      color: brand?.color ?? overlay?.color ?? '#FFFFFF',
      background: brand ? brand.background : (overlay?.background ?? null),
    };
  };
  const layer = (id: string, role: TextLayer['role'], text: string, look: ReturnType<typeof base>, extra: Partial<TextLayer> = {}): TextLayer => ({
    id,
    text,
    role,
    x: area.x + area.w / 2,
    width: Math.min(0.9, area.w * 0.95),
    align: 'center',
    ...look,
    ...extra,
  });

  const headline = content.headline?.trim();
  if (headline) layers.push(layer('headline', 'headline', headline, base('headline')));

  const price = content.price?.trim();
  const was = content.wasPrice?.trim();
  const deal = content.deal?.trim();
  const priceLook = base('price');
  const top = area.y + 0.02;
  // Stack upwards from the price position: price, old price above it, deal badge on top.
  let y = priceLook.y;
  if (price) layers.push(layer('price', 'price', price, priceLook));
  if (was) {
    const size = priceLook.size * 0.62;
    y = price ? y - priceLook.size * 0.75 - size * 0.9 : y;
    layers.push(layer('was-price', 'was-price', was, { ...priceLook, y: Math.max(top, y), size, weight: 600, color: '#FFFFFF', background: null }, { strike: true }));
    y -= size * 0.5;
  }
  if (deal) {
    const size = priceLook.size * 1.05;
    const background = palette ? palette.accent : DEAL_RED;
    y = price || was ? y - priceLook.size * 0.5 - size * 0.9 : y;
    layers.push(layer('deal', 'deal', deal, { ...priceLook, y: Math.max(top, y), size, weight: 800, background, color: readableOn(background) }));
  }

  const cta = content.cta?.trim();
  if (cta) layers.push(layer('cta', 'cta', cta, base('cta')));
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
