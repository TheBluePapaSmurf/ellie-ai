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

/** Used when no safe-area preset matches the aspect ratio. */
export const FALLBACK_SAFE_AREA: FrameRect = { x: 0.06, y: 0.08, w: 0.88, h: 0.8 };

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
 * inside the platform safe area. Offer texts stack upwards from the price: the old price (smaller,
 * crossed out), free shipping, then the discount and bundle badges.
 */
export function defaultLayers(
  content: OverlayContent,
  styles: readonly TypographyStyle[],
  safeArea: SafeAreaData | null,
  palette?: BrandPalette | null,
): TextLayer[] {
  const area = safeArea?.safeArea ?? FALLBACK_SAFE_AREA;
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
  let stacked = Boolean(price || was);
  const shipping = content.shipping?.trim();
  if (shipping) {
    const size = priceLook.size * 0.5;
    const background = palette ? palette.primary : '#111827';
    y = stacked ? y - priceLook.size * 0.45 - size * 0.9 : y;
    layers.push(layer('shipping', 'shipping', shipping, { ...priceLook, y: Math.max(top, y), size, weight: 700, background, color: readableOn(background) }));
    stacked = true;
  }
  // Discount and bundle badges on top; two badges stack, each a full badge.
  const background = palette ? palette.accent : DEAL_RED;
  for (const [id, text] of [['deal', deal], ['bundle', content.bundle?.trim()]] as const) {
    if (!text) continue;
    const size = priceLook.size * 1.05;
    y = stacked ? y - priceLook.size * 0.5 - size * 0.9 : y;
    layers.push(layer(id, 'deal', text, { ...priceLook, y: Math.max(top, y), size, weight: 800, background, color: readableOn(background) }));
    stacked = true;
  }

  const cta = content.cta?.trim();
  if (cta) layers.push(layer('cta', 'cta', cta, base('cta')));
  return layers;
}

function normalizeWeight(weight: number): TextLayer['weight'] {
  const allowed = [400, 500, 600, 700, 800] as const;
  return allowed.reduce((best, w) => (Math.abs(w - weight) < Math.abs(best - weight) ? w : best), 700);
}

/** A word without letters or digits (an emoji, "!"): it stays on the line of the word before it. */
const isLoose = (word: string) => !/[\p{L}\p{N}]/u.test(word);

/**
 * Greedy word wrap with a pluggable measure function (canvas on the server, tests in memory). An
 * emoji never starts a line on its own ("winkelmandje 🛒" moves down together).
 */
export function wrapText(text: string, maxWidth: number, measure: (s: string) => number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    const words = paragraph
      .split(/\s+/)
      .filter(Boolean)
      .reduce<string[]>((out, word) => {
        if (out.length > 0 && isLoose(word)) out[out.length - 1] += ` ${word}`;
        else out.push(word);
        return out;
      }, []);
    for (const word of words) {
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
