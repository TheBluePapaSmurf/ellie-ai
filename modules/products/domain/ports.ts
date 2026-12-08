import type { CursorPosition } from '@ellie/core';

export interface ProductImageRecord {
  id: string;
  position: number;
  storageKey: string;
  thumbKey: string;
  contentType: string;
  width: number;
  height: number;
  sizeBytes: number;
}

export interface ProductRecord {
  id: string;
  userId: string;
  name: string;
  brand: string;
  description: string | null;
  /** Standard price in euro cents; null = not set. */
  priceCents: number | null;
  /** Raw JSON; validated as BrandStyle where it's read. */
  brandStyle: unknown;
  /** Raw JSON; read with `readOffer` (domain/offer.ts). */
  offer: unknown;
  favorite: boolean;
  tiktokProductId: string | null;
  /** Short spoken name / real brand (ProductNames); null = not named yet. */
  shortName: string | null;
  shortBrand: string | null;
  /** women | men | all (ProductNames); null = not known yet. */
  audience: string | null;
  /** Visual description from the photos (ProductLooks) and the photo ids it was written from; null = none yet. */
  look: string | null;
  lookSource: string | null;
  /** Raw JSON; read with `readSnapshot` (domain/shop-import.ts). */
  shopSnapshot: unknown;
  importedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  images: ProductImageRecord[];
}

/** A product to insert (favourite off; the TikTok Shop id and import fields are optional). */
export type NewProductRecord = Omit<ProductRecord, 'createdAt' | 'updatedAt' | 'favorite' | 'tiktokProductId' | 'shopSnapshot' | 'importedAt' | 'shortName' | 'shortBrand' | 'audience' | 'offer' | 'look' | 'lookSource'> & {
  tiktokProductId?: string | null;
  offer?: object | null;
  shopSnapshot?: object | null;
  importedAt?: Date | null;
};

export interface ProductSummaryRecord {
  id: string;
  name: string;
  brand: string;
  createdAt: Date;
  updatedAt: Date;
  imageCount: number;
  coverThumbKey: string | null;
  priceCents: number | null;
  brandStyle: unknown;
  favorite: boolean;
  importedAt: Date | null;
}

export interface ProductFieldChanges {
  name?: string;
  brand?: string;
  description?: string | null;
  /** null clears it. */
  priceCents?: number | null;
  /** null clears it. */
  brandStyle?: object | null;
  favorite?: boolean;
  /** null clears it. */
  tiktokProductId?: string | null;
  /** null clears it. */
  offer?: object | null;
  /** Shop import only. */
  shopSnapshot?: object;
  importedAt?: Date;
}

export interface ProductImageChanges {
  keep: { id: string; position: number }[];
  add: ProductImageRecord[];
  remove: string[];
}

/** Persistence port. Every read is scoped to the owner, so cross-user access is impossible by construction. */
export interface ProductRepository {
  /** Returns up to `limit + 1` rows (the extra row signals a next page). Newest first. */
  listByUser(
    userId: string,
    page: { limit: number; after: CursorPosition | null; search?: string },
  ): Promise<ProductSummaryRecord[]>;
  findOwned(userId: string, productId: string): Promise<ProductRecord | null>;
  /** The live product linked to this TikTok Shop product (at most one: unique index). */
  findByShopProduct(userId: string, tiktokProductId: string): Promise<ProductRecord | null>;
  create(product: NewProductRecord): Promise<ProductRecord>;
  update(productId: string, fields: ProductFieldChanges, images?: ProductImageChanges): Promise<ProductRecord>;
  softDelete(userId: string, productId: string): Promise<boolean>;
  /** Every live product of the user that has at least one photo (Daily Drops picks from these). */
  listCatalog(userId: string): Promise<ProductCatalogEntry[]>;
}

export interface ProductCatalogEntry {
  id: string;
  name: string;
  brand: string;
  shortName: string | null;
  shortBrand: string | null;
  description: string | null;
  favorite: boolean;
  priceCents: number | null;
  tiktokProductId: string | null;
}

export const PRODUCT_REPOSITORY = Symbol('PRODUCT_REPOSITORY');

/** What a shop link gives away without a browser: TikTok's own link preview (title + photo). */
export type ShopLinkResult =
  /** `title`/`photo` null when TikTok gave no preview but the link did name the product. */
  | { kind: 'product'; productId: string; title: string | null; photo: { data: Buffer; contentType: string } | null }
  /** A TikTok link, but not to a product (a video, profile, …). */
  | { kind: 'not-a-product' }
  /** TikTok answered with a bot check or nothing usable. */
  | { kind: 'unreadable' };

/** Port: reads a pasted TikTok Shop link. Infrastructure (HTTP) lives in server/. */
export interface ShopLinkReader {
  read(url: string): Promise<ShopLinkResult>;
}

export const SHOP_LINK_READER = Symbol('SHOP_LINK_READER');
