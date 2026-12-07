import type { ShopProvider } from '../contracts';
import type { VariantPrice } from './product-mapping';

/** A stored connection; tokens stay encrypted until the service needs them. */
export interface ShopConnectionRecord {
  id: string;
  userId: string;
  provider: ShopProvider;
  sellerId: string;
  shopId: string;
  shopName: string;
  shopCipher: string;
  region: string;
  accessTokenEnc: string;
  accessTokenExpiresAt: Date;
  refreshTokenEnc: string;
  refreshTokenExpiresAt: Date;
  createdAt: Date;
}

export interface ShopConnectionRepository {
  find(userId: string, provider: ShopProvider): Promise<ShopConnectionRecord | null>;
  /** One connection per user and provider: connecting again replaces it. */
  upsert(record: Omit<ShopConnectionRecord, 'createdAt'>): Promise<ShopConnectionRecord>;
  updateTokens(id: string, tokens: Pick<ShopConnectionRecord, 'accessTokenEnc' | 'accessTokenExpiresAt' | 'refreshTokenEnc' | 'refreshTokenExpiresAt'>): Promise<void>;
  delete(userId: string, provider: ShopProvider): Promise<boolean>;
}

export const SHOP_CONNECTION_REPOSITORY = Symbol('SHOP_CONNECTION_REPOSITORY');

/** Tokens as the provider grants them. */
export interface GrantedTokens {
  sellerId: string;
  accessToken: string;
  accessTokenExpiresAt: Date;
  refreshToken: string;
  refreshTokenExpiresAt: Date;
}

export interface AuthorizedShop {
  shopId: string;
  name: string;
  region: string;
  cipher: string;
}

/** A product as the provider describes it, before Ellie's rules are applied. */
export interface ProviderProduct {
  productId: string;
  title: string;
  descriptionHtml: string | null;
  brand: string | null;
  imageUrls: string[];
  prices: VariantPrice[];
}

/** One page of the shop's live products (ids only; details come from `product`). */
export interface ProviderProductPage {
  products: { productId: string; updatedAt: Date | null }[];
  /** Null on the last page. */
  nextPageToken: string | null;
}

/** Provider errors the service acts on; everything else is "unavailable". */
export type GatewayProblem = 'not-found' | 'unauthorized' | 'unavailable';

export class GatewayError extends Error {
  constructor(
    readonly problem: GatewayProblem,
    message: string,
  ) {
    super(message);
  }
}

/**
 * Port: the shop provider's Open API (TikTok Shop). Only the gateway knows URLs, signing and
 * payload shapes, so a change on TikTok's side touches one file.
 */
export interface ShopGateway {
  readonly provider: ShopProvider;
  /** True for the offline demo gateway. */
  readonly demo: boolean;
  authorizeUrl(state: string): string;
  exchangeCode(code: string): Promise<GrantedTokens>;
  refresh(refreshToken: string): Promise<GrantedTokens>;
  authorizedShops(accessToken: string): Promise<AuthorizedShop[]>;
  product(accessToken: string, shopCipher: string, productId: string): Promise<ProviderProduct>;
  /** The shop's live (sellable) products, one page at a time, in the provider's order. */
  listProducts(accessToken: string, shopCipher: string, pageToken: string | null): Promise<ProviderProductPage>;
  /** Downloads a product image from the provider's CDN; null when it isn't a usable image. */
  image(url: string): Promise<{ data: Uint8Array; contentType: string } | null>;
}

export const SHOP_GATEWAY = Symbol('SHOP_GATEWAY');

/** Port: encrypts tokens at rest. */
export interface TokenCipher {
  encrypt(plain: string): string;
  decrypt(sealed: string): string;
}

/** Port: signed, short-lived OAuth state (who started the connection and where to return). */
export interface StateSigner {
  sign(payload: { userId: string; returnTo: string }): string;
  /** Null when tampered with or expired. */
  verify(state: string): { userId: string; returnTo: string } | null;
}
