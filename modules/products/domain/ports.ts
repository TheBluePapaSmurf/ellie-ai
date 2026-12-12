import type { ProductSort } from '../contracts';
import type { ProductCursor } from './product-query';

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

/** One page of the library: filters combine (AND); `after` belongs to `sort`. */
export interface ProductListFilter {
  limit: number;
  sort: ProductSort;
  after: ProductCursor | null;
  /** Every word must match name, short name, brand, short brand or TikTok id (searchTerms). */
  terms: readonly string[];
  favorite?: boolean;
  brand?: string;
  listId?: string;
}

export interface ProductSummaryRecord {
  id: string;
  name: string;
  /** The A–Z sort key (lower-case name); the name cursor carries it. */
  sortName: string;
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
  listByUser(userId: string, filter: ProductListFilter): Promise<ProductSummaryRecord[]>;
  /** Brands of the user's live products with their counts, A–Z. */
  listBrands(userId: string): Promise<{ brand: string; count: number }[]>;
  findOwned(userId: string, productId: string): Promise<ProductRecord | null>;
  /** The live product linked to this TikTok Shop product (at most one: unique index). */
  findByShopProduct(userId: string, tiktokProductId: string): Promise<ProductRecord | null>;
  create(product: NewProductRecord): Promise<ProductRecord>;
  update(productId: string, fields: ProductFieldChanges, images?: ProductImageChanges): Promise<ProductRecord>;
  /**
   * Soft-deletes the user's live products among `productIds` and takes them out of every list, in one
   * transaction. Returns how many were deleted (someone else's or already deleted ids are skipped).
   */
  softDeleteMany(userId: string, productIds: readonly string[]): Promise<number>;
  /** Sets favourite on the user's live products among `productIds`; returns how many matched. */
  setFavoriteMany(userId: string, productIds: readonly string[], favorite: boolean): Promise<number>;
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

export interface ProductListRecord {
  id: string;
  name: string;
  /** Live products in the list. */
  productCount: number;
  updatedAt: Date;
}

/** Persistence port for the user's named product lists. Every call is scoped to the owner. */
export interface ProductListRepository {
  /** The user's lists, A–Z by name. */
  list(userId: string): Promise<ProductListRecord[]>;
  find(userId: string, listId: string): Promise<ProductListRecord | null>;
  countLists(userId: string): Promise<number>;
  /** 'duplicate' = the user already has a list with that name (case-insensitive). */
  create(list: { id: string; userId: string; name: string }): Promise<ProductListRecord | 'duplicate'>;
  /** null = not the user's list; 'duplicate' as for create. */
  rename(userId: string, listId: string, name: string): Promise<ProductListRecord | null | 'duplicate'>;
  /** Deletes the list itself (products stay); false = not the user's list. */
  delete(userId: string, listId: string): Promise<boolean>;
  /**
   * Adds the user's live products among `productIds` (others and duplicates skipped) and removes
   * `remove`, in one transaction; touches the list's updatedAt. null = not the user's list.
   */
  changeProducts(userId: string, listId: string, change: { add: readonly string[]; remove: readonly string[] }): Promise<ProductListRecord | null>;
}

export const PRODUCT_LIST_REPOSITORY = Symbol('PRODUCT_LIST_REPOSITORY');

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
