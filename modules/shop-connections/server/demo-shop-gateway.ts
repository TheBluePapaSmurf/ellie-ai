import { solidPng } from '@ellie/ai-providers';
import type { AuthorizedShop, GrantedTokens, ProviderProduct, ShopGateway } from '../domain/ports';

const HOUR = 60 * 60 * 1000;
const COLOURS: [number, number, number][] = [
  [232, 200, 150],
  [150, 190, 220],
  [200, 160, 200],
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
    return {
      productId,
      title: 'DEMO Glow Serum 30ml – Vitamine C & Hyaluronzuur, Stralende Huid, Cadeautip, GS-030',
      descriptionHtml:
        '<p>Licht serum met <b>15% vitamine C</b> en hyaluronzuur.</p><ul><li>Amberkleurig glazen flesje met pipet</li><li>Parfumvrij en vegan</li></ul>',
      brand: 'Demo Skin',
      imageUrls: COLOURS.map((_, i) => `demo://image/${i}`),
      prices: [
        { listPrice: '24.95', currentPrice: '17.96', currency: 'EUR' },
        { listPrice: '29.95', currentPrice: '29.95', currency: 'EUR' },
      ],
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
