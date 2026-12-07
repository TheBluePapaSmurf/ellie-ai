/** Zod-free part of the shop-connections contract (the Chrome extension shows the connection). */

export const SHOP_CONNECTIONS_API = '/api/shop-connections';

export type ShopProvider = 'tiktok-shop';

export interface ShopConnectionDto {
  provider: ShopProvider;
  shopName: string;
  region: string;
  connectedAt: string;
  /** The seller's authorization ran out: connect again. */
  needsReconnect: boolean;
}

export interface ShopConnectionsDto {
  tiktokShop: {
    /** Connecting is possible here (app keys configured, or the demo connection in development). */
    available: boolean;
    /** Demo mode: a fake TikTok Shop with sample products, no real TikTok calls. */
    demo: boolean;
    connection: ShopConnectionDto | null;
  };
}
