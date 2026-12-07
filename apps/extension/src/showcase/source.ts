import type { ShowcaseProductPayload } from '@ellie/mod-products/contracts/extension';

/**
 * ALL knowledge of TikTok's showcase list lives here. It is the JSON TikTok Studio itself loads for
 * "Add link → Products" (the creator's showcase: affiliate products of other sellers), read in the
 * user's own signed-in tab. Read-only: nothing on TikTok is changed.
 * Captured 2026-12-07: `data.products[]` with product_id, title, format_available_price ("€ 32,97"),
 * seller_info.shop_name, cover, images[] ({uri, url_list[]}), is_hide, source ("Affiliate").
 */
export const SHOWCASE_LIST_URL = 'https://shop.tiktok.com/api/v1/streamer_desktop/showcase_product/list';
/** Studio asks 6 per page; we ask a few more, still a page a human could scroll. */
export const SHOWCASE_PAGE_SIZE = 20;
/** Safety stop (Ellie keeps at most 1000). */
export const SHOWCASE_MAX_PRODUCTS = 1000;
const MAX_IMAGES = 9;

export function showcasePageUrl(offset: number): string {
  return `${SHOWCASE_LIST_URL}?offset=${offset}&count=${SHOWCASE_PAGE_SIZE}`;
}

interface RawImage {
  uri?: unknown;
  url_list?: unknown;
}

interface RawProduct {
  product_id?: unknown;
  title?: unknown;
  format_available_price?: unknown;
  seller_info?: { shop_name?: unknown } | null;
  cover?: RawImage | null;
  images?: unknown;
  is_hide?: unknown;
}

export type ShowcasePage =
  | { kind: 'page'; products: ShowcaseProductPayload[]; /** Rows TikTok returned (also unusable ones): fewer than asked = last page. */ rows: number }
  /** Not signed in, or TikTok answered something we don't understand. */
  | { kind: 'error'; message: string };

/** One page of TikTok's answer → products Ellie can import (rows without id, title or photo are skipped). */
export function parseShowcasePage(json: unknown): ShowcasePage {
  const body = json as { code?: unknown; message?: unknown; data?: { products?: unknown } } | null;
  if (!body || typeof body !== 'object') return { kind: 'error', message: 'TikTok answered something unexpected' };
  if (body.code !== 0) return { kind: 'error', message: `TikTok refused the showcase list (${String(body.message ?? body.code)})` };
  const rows = Array.isArray(body.data?.products) ? (body.data.products as RawProduct[]) : [];
  const products = rows.flatMap((row): ShowcaseProductPayload[] => {
    const productId = typeof row.product_id === 'string' && /^\d{5,25}$/.test(row.product_id) ? row.product_id : null;
    const title = typeof row.title === 'string' ? row.title.trim().slice(0, 500) : '';
    if (!productId || !title || row.is_hide === true) return [];
    const raw = Array.isArray(row.images) && row.images.length > 0 ? (row.images as RawImage[]) : row.cover ? [row.cover] : [];
    const images = raw.flatMap(imageOf).slice(0, MAX_IMAGES);
    if (images.length === 0) return [];
    const shopName = typeof row.seller_info?.shop_name === 'string' && row.seller_info.shop_name.trim() ? row.seller_info.shop_name.trim().slice(0, 200) : null;
    return [{ productId, title, priceCents: priceCents(row.format_available_price), shopName, images }];
  });
  return { kind: 'page', products, rows: rows.length };
}

function imageOf(image: RawImage): { uri: string; url: string }[] {
  const url = Array.isArray(image.url_list) ? image.url_list.find((u): u is string => typeof u === 'string' && u.startsWith('https://')) : undefined;
  if (!url) return [];
  const uri = typeof image.uri === 'string' && image.uri ? image.uri : new URL(url).pathname;
  return [{ uri: uri.slice(0, 500), url }];
}

/** "€ 32,97" / "€1.299,00" / "€ 9" → cents; anything else → null. */
export function priceCents(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  // `\s` also matches the non-breaking space TikTok puts after the euro sign.
  const match = /(\d{1,3}(?:[.\s]\d{3})*|\d+)(?:,(\d{1,2}))?/.exec(value);
  if (!match) return null;
  const euros = Number(match[1]!.replace(/[.\s]/g, ''));
  const cents = match[2] ? Number(match[2].padEnd(2, '0')) : 0;
  return Number.isFinite(euros) ? euros * 100 + cents : null;
}
