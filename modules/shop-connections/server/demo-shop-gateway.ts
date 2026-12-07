import { solidPng } from '@ellie/ai-providers';
import type { AuthorizedShop, GrantedTokens, ProviderProduct, ProviderProductPage, ShopGateway } from '../domain/ports';

const HOUR = 60 * 60 * 1000;
const COLOURS: [number, number, number][] = [
  [232, 200, 150],
  [150, 190, 220],
  [200, 160, 200],
];

/** The demo shop's catalogue (the shop import lists these; any other id answers with the serum). */
export const DEMO_SHOP_PRODUCTS: { productId: string; title: string; brand: string | null; descriptionHtml: string; prices: ProviderProduct['prices']; images: number[] }[] = [
  {
    productId: '1729000000000000001',
    title: 'DEMO Glow Serum 30ml – Vitamine C & Hyaluronzuur, Stralende Huid, Cadeautip, GS-030',
    brand: 'Demo Skin',
    descriptionHtml:
      '<p>Licht serum met <b>15% vitamine C</b> en hyaluronzuur.</p><ul><li>Amberkleurig glazen flesje met pipet</li><li>Parfumvrij en vegan</li></ul>',
    prices: [
      { listPrice: '24.95', currentPrice: '17.96', currency: 'EUR' },
      { listPrice: '29.95', currentPrice: '29.95', currency: 'EUR' },
    ],
    images: [0, 1, 2],
  },
  {
    productId: '1729000000000000002',
    title: 'DEMO Bamboe Haarborstel – Antiklit, Duurzaam',
    brand: null,
    descriptionHtml: '<p>Borstel met bamboe handvat en zachte pinnen.</p>',
    prices: [{ listPrice: '12.50', currentPrice: null, currency: 'EUR' }],
    images: [1, 0],
  },
  {
    productId: '1729000000000000003',
    title: 'DEMO Lavendel Kussenspray 100ml',
    brand: 'Demo Sleep',
    descriptionHtml: '<p>Kussenspray met echte lavendelolie.</p>',
    prices: [{ listPrice: '9.95', currentPrice: '7.95', currency: 'EUR' }],
    images: [2],
  },
];

/**
 * Offline stand-in for the TikTok Shop Open API (development without app keys): consent is
 * skipped (straight back to the callback) and every product id answers with a sample product
 * that has a sale price, so the "regular price, not the sale price" rule is visible.
 */
export class DemoShopGateway implements ShopGateway {
  readonly provider = 'tiktok-shop' as const;
  readonly demo = true;

  constructor(
    private readonly appUrl: string,
    private readonly now: () => number = Date.now,
  ) {}

  authorizeUrl(state: string): string {
    const url = new URL('/api/shop-connections/tiktok-shop/callback', this.appUrl);
    url.searchParams.set('code', 'demo-code');
    url.searchParams.set('state', state);
    return url.toString();
  }

  async exchangeCode(): Promise<GrantedTokens> {
    return this.tokens();
  }

  async refresh(): Promise<GrantedTokens> {
    return this.tokens();
  }

  async authorizedShops(): Promise<AuthorizedShop[]> {
    return [{ shopId: 'demo-shop', name: 'Demo Shop (test)', region: 'NL', cipher: 'demo-cipher' }];
  }

  async product(_accessToken: string, _shopCipher: string, productId: string): Promise<ProviderProduct> {
    const sample = DEMO_SHOP_PRODUCTS.find((p) => p.productId === productId) ?? DEMO_SHOP_PRODUCTS[0]!;
    return {
      productId,
      title: sample.title,
      descriptionHtml: sample.descriptionHtml,
      brand: sample.brand,
      imageUrls: sample.images.map((i) => `demo://image/${i}`),
      prices: sample.prices,
    };
  }

  /** Two pages, so paging is exercised offline too. */
  async listProducts(_accessToken: string, _shopCipher: string, pageToken: string | null): Promise<ProviderProductPage> {
    const start = pageToken === 'demo-page-2' ? 2 : 0;
    const slice = DEMO_SHOP_PRODUCTS.slice(start, start + 2);
    return {
      products: slice.map((p) => ({ productId: p.productId, updatedAt: null })),
      nextPageToken: start === 0 ? 'demo-page-2' : null,
    };
  }

  async image(url: string): Promise<{ data: Uint8Array; contentType: string } | null> {
    const colour = COLOURS[Number(url.split('/').pop())];
    return colour ? { data: solidPng(1000, 1000, colour), contentType: 'image/png' } : null;
  }

  private tokens(): GrantedTokens {
    return {
      sellerId: 'demo-seller',
      accessToken: 'demo-access-token',
      accessTokenExpiresAt: new Date(this.now() + 7 * 24 * HOUR),
      refreshToken: 'demo-refresh-token',
      refreshTokenExpiresAt: new Date(this.now() + 365 * 24 * HOUR),
    };
  }
}
