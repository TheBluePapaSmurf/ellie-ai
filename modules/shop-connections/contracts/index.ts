import { z } from 'zod';

export * from './extension';

/** Public contract of the shop-connections module (browser + API + other modules such as products). */

/** Where to come back after TikTok's consent screen: an app path, never another site. */
export const StartConnectInput = z.object({
  returnTo: z
    .string()
    .regex(/^\/(?!\/)[A-Za-z0-9/_-]*$/, 'Invalid return path')
    .max(200)
    .default('/products/new'),
});
export type StartConnectInput = z.infer<typeof StartConnectInput>;

export interface ConnectRedirectDto {
  url: string;
}

/** Query TikTok sends back to our redirect URL. */
export const ConnectCallbackQuery = z.object({
  code: z.string().min(1).max(2000).optional(),
  state: z.string().min(1).max(2000),
  error: z.string().max(200).optional(),
});
export type ConnectCallbackQuery = z.infer<typeof ConnectCallbackQuery>;

// ---- Port for other modules (products) ----

export interface ShopProductImage {
  data: Uint8Array;
  contentType: string;
  width: number;
  height: number;
}

/** A product from the seller's own connected shop. */
export interface ShopProduct {
  productId: string;
  title: string;
  /** Plain text (the shop's HTML stripped), or null. */
  description: string | null;
  brand: string | null;
  /** The connected shop's name (a fallback when the product names no brand). */
  shopName: string;
  /** Regular price in euro cents: the list price before any discount, lowest over the variants. Null when not in euros. */
  regularPriceCents: number | null;
  /** Main images in the shop's order, already downloaded. */
  images: ShopProductImage[];
}

export type ShopProductLookup =
  | { kind: 'found'; product: ShopProduct }
  /** No (working) connection for this user. */
  | { kind: 'not-connected' }
  /** The product isn't in the seller's connected shop (someone else's product). */
  | { kind: 'not-in-shop' }
  /** The connection needs to be made again (authorization expired or revoked). */
  | { kind: 'reconnect' }
  /** TikTok didn't answer usefully right now. */
  | { kind: 'unavailable' };

/** A live product in the seller's shop, as the product list names it. */
export interface ShopProductRef {
  productId: string;
  /** When the shop last changed it (ISO), when the provider tells; lets an import skip unchanged products. */
  updatedAt: string | null;
}

export type ShopProductPage =
  | { kind: 'page'; products: ShopProductRef[]; /** Null on the last page. */ nextPageToken: string | null }
  | { kind: 'not-connected' }
  | { kind: 'reconnect' }
  | { kind: 'unavailable' };

/** Port: reads products from the user's own connected shop. Owner-scoped by userId. */
export interface ShopCatalog {
  findProduct(userId: string, productId: string, options: { maxImages: number }): Promise<ShopProductLookup>;
  /** The shop's live products, one page at a time (start with null; pass `nextPageToken` on). */
  listProducts(userId: string, pageToken: string | null): Promise<ShopProductPage>;
}

export const SHOP_CATALOG = Symbol('SHOP_CATALOG');
