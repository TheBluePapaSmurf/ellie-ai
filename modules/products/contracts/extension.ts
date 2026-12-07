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

export interface ShopImportDto {
  id: string;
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

export interface ShopImportOverviewDto {
  /** The newest import, or null when the seller never imported. */
  latest: ShopImportDto | null;
}
