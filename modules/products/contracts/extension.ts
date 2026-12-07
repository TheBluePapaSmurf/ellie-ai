/**
 * Zod-free part of the products contract, so the Chrome extension's bundles stay small: the
 * TikTok Shop import as the extension popup starts and follows it.
 */

export const PRODUCTS_API = '/api/products';

/** Fields the shop import fills; a field the seller edited in Ellie is a conflict, never overwritten. */
export const IMPORT_FIELDS = ['name', 'brand', 'description', 'priceCents', 'images'] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];

export interface ImportConflictDto {
  productId: string;
  productName: string;
  /** Text fields as text, `priceCents` in cents, `images` as a photo count. */
  fields: { field: ImportField; current: string | number | null; shop: string | number | null }[];
}

export type ShopImportProblem = 'not-connected' | 'reconnect' | 'unavailable' | 'stale';

/** shop: the seller's own connected TikTok Shop; showcase: the creator's showcase (via the extension). */
export type ImportSource = 'shop' | 'showcase';

export interface ShopImportDto {
  id: string;
  source: ImportSource;
  status: 'queued' | 'running' | 'done' | 'failed';
  created: number;
  updated: number;
  unchanged: number;
  failed: number;
  conflicts: ImportConflictDto[];
  error: ShopImportProblem | null;
  createdAt: string;
  finishedAt: string | null;
}

/** Products the extension sends per request. */
export const MAX_SHOWCASE_BATCH = 50;
/** At most this many showcase products are kept per user. */
export const MAX_SHOWCASE_PRODUCTS = 1000;

/** One product of the creator's showcase as the extension read it in TikTok Studio. */
export interface ShowcaseProductPayload {
  /** TikTok Shop product id (digits): the same id TikTok Studio's product link uses. */
  productId: string;
  title: string;
  /** The price TikTok shows (euro cents); null when it couldn't be read. */
  priceCents: number | null;
  /** The selling shop (becomes the brand). */
  shopName: string | null;
  /** Photos in the shop's order; `uri` is stable, `url` a short-lived download link. */
  images: { uri: string; url: string }[];
}

/**
 * One request of a showcase read. All requests of one read share `syncId`; the last one has
 * `final: true`, which removes products that left the showcase and queues the import.
 */
export interface ShowcaseBatch {
  syncId: string;
  products: ShowcaseProductPayload[];
  final: boolean;
}

export interface ShowcaseBatchResultDto {
  received: number;
  /** The queued import (final request only); null while the read goes on. */
  import: ShopImportDto | null;
}

export interface ShopImportOverviewDto {
  /** The newest import, or null when the seller never imported. */
  latest: ShopImportDto | null;
}
