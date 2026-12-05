/**
 * Pure rules for turning a shop's product into Ellie's product fields (no I/O, provider-neutral).
 */

/** One variant's prices as the shop reports them (decimal strings, e.g. "24.95"). */
export interface VariantPrice {
  /** The list price before any discount. */
  listPrice: string | null;
  /** The price the buyer pays now (may be discounted). */
  currentPrice: string | null;
  currency: string | null;
}

const MAX_PRICE_CENTS = 10_000_000;

/**
 * The regular (standard) price in euro cents: each variant's list price (its current price when no
 * list price is given), lowest over the variants. Never a sale price when a list price exists.
 * Null when there is no euro price.
 */
export function regularPriceCents(variants: readonly VariantPrice[]): number | null {
  const cents = variants
    .filter((v) => (v.currency ?? '').trim().toUpperCase() === 'EUR')
    .map((v) => toCents(v.listPrice) ?? toCents(v.currentPrice))
    .filter((c): c is number => c !== null);
  return cents.length ? Math.min(...cents) : null;
}

/** "24.95" / "24,95" / "24" → 2495; anything else → null. */
export function toCents(value: string | null | undefined): number | null {
  if (!value) return null;
  const match = /^\s*(\d{1,7})(?:[.,](\d{1,2}))?\s*$/.exec(value);
  if (!match) return null;
  const cents = Number(match[1]) * 100 + Number((match[2] ?? '0').padEnd(2, '0'));
  return cents > 0 && cents < MAX_PRICE_CENTS ? cents : null;
}

/** Shop descriptions are HTML: keep the words and paragraph breaks, drop tags, images and scripts. */
export function htmlToText(html: string | null | undefined, max = 4000): string | null {
  if (!html) return null;
  const text = html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    // Last, so "&amp;lt;" stays the text "&lt;".
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
  if (!text) return null;
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/** Access tokens are refreshed a little before they run out, so a call never starts with a dead token. */
export const REFRESH_MARGIN_MS = 10 * 60 * 1000;

export function needsRefresh(accessTokenExpiresAt: Date, now: Date): boolean {
  return accessTokenExpiresAt.getTime() - now.getTime() < REFRESH_MARGIN_MS;
}
