import { AppError, newId } from '@ellie/core';
import { inspectImage } from '@ellie/imaging';
import type { Logger } from '@ellie/observability';
import type {
  ConnectCallbackQuery,
  ShopCatalog,
  ShopConnectionsDto,
  ShopProductImage,
  ShopProductLookup,
  ShopProductPage,
} from '../contracts';
import { htmlToText, needsRefresh, regularPriceCents } from '../domain/product-mapping';
import {
  GatewayError,
  type ShopConnectionRecord,
  type ShopConnectionRepository,
  type ShopGateway,
  type StateSigner,
  type TokenCipher,
} from '../domain/ports';

const PROVIDER = 'tiktok-shop' as const;

/** How the callback ends: back to the page the seller started from, with a status for the UI. */
export type ConnectOutcome = 'connected' | 'cancelled' | 'no-shop' | 'failed';

/**
 * Seller ↔ TikTok Shop connection: OAuth (signed state, code exchange), encrypted tokens,
 * refresh before expiry, and the ShopCatalog port products uses to read the seller's own products.
 */
export class ShopConnectionsService implements ShopCatalog {
  constructor(
    private readonly repo: ShopConnectionRepository,
    /** Null when TikTok Shop isn't set up in this environment. */
    private readonly gateway: ShopGateway | null,
    private readonly cipher: TokenCipher,
    private readonly states: StateSigner,
    private readonly logger: Logger,
    private readonly options: { appUrl: string },
    private readonly now: () => Date = () => new Date(),
  ) {}

  async overview(userId: string): Promise<ShopConnectionsDto> {
    const connection = this.gateway ? await this.repo.find(userId, PROVIDER) : null;
    return {
      tiktokShop: {
        available: this.gateway !== null,
        demo: this.gateway?.demo ?? false,
        connection: connection
          ? {
              provider: PROVIDER,
              shopName: connection.shopName,
              region: connection.region,
              connectedAt: connection.createdAt.toISOString(),
              needsReconnect: connection.refreshTokenExpiresAt <= this.now(),
            }
          : null,
      },
    };
  }

  start(userId: string, returnTo: string): { url: string } {
    if (!this.gateway) throw new AppError('UNAVAILABLE', 'Connecting a TikTok Shop isn’t set up yet.');
    return { url: this.gateway.authorizeUrl(this.states.sign({ userId, returnTo })) };
  }

  /** Back from TikTok's consent screen. Answers the app URL to send the browser to. */
  async callback(sessionUserId: string, query: ConnectCallbackQuery): Promise<string> {
    const state = this.states.verify(query.state);
    // A state from another user or an old tab is never applied.
    if (!state || state.userId !== sessionUserId) return this.back('/products/new', 'failed');
    if (!this.gateway) return this.back(state.returnTo, 'failed');
    if (query.error || !query.code) return this.back(state.returnTo, 'cancelled');

    try {
      const tokens = await this.gateway.exchangeCode(query.code);
      const [shop] = await this.gateway.authorizedShops(tokens.accessToken);
      if (!shop) return this.back(state.returnTo, 'no-shop');
      await this.repo.upsert({
        id: newId(),
        userId: sessionUserId,
        provider: PROVIDER,
        sellerId: tokens.sellerId,
        shopId: shop.shopId,
        shopName: shop.name,
        shopCipher: shop.cipher,
        region: shop.region,
        accessTokenEnc: this.cipher.encrypt(tokens.accessToken),
        accessTokenExpiresAt: tokens.accessTokenExpiresAt,
        refreshTokenEnc: this.cipher.encrypt(tokens.refreshToken),
        refreshTokenExpiresAt: tokens.refreshTokenExpiresAt,
      });
      return this.back(state.returnTo, 'connected');
    } catch (error) {
      this.logger.warn({ err: error }, 'TikTok Shop connection failed');
      return this.back(state.returnTo, 'failed');
    }
  }

  /** Deletes the connection (and its tokens). The seller can also revoke Ellie in TikTok Seller Center. */
  async disconnect(userId: string): Promise<void> {
    await this.repo.delete(userId, PROVIDER);
  }

  async findProduct(userId: string, productId: string, options: { maxImages: number }): Promise<ShopProductLookup> {
    if (!this.gateway) return { kind: 'not-connected' };
    const connection = await this.repo.find(userId, PROVIDER);
    if (!connection) return { kind: 'not-connected' };
    if (connection.refreshTokenExpiresAt <= this.now()) return { kind: 'reconnect' };

    try {
      const accessToken = await this.accessToken(this.gateway, connection);
      const product = await this.gateway.product(accessToken, connection.shopCipher, productId);
      const images = await this.images(this.gateway, product.imageUrls.slice(0, options.maxImages));
      return {
        kind: 'found',
        product: {
          productId: product.productId,
          title: product.title,
          description: htmlToText(product.descriptionHtml),
          brand: product.brand,
          shopName: connection.shopName,
          regularPriceCents: regularPriceCents(product.prices),
          images,
        },
      };
    } catch (error) {
      if (error instanceof GatewayError && error.problem === 'not-found') return { kind: 'not-in-shop' };
      if (error instanceof GatewayError && error.problem === 'unauthorized') return { kind: 'reconnect' };
      this.logger.warn({ err: error }, 'TikTok Shop product lookup failed');
      return { kind: 'unavailable' };
    }
  }

  async listProducts(userId: string, pageToken: string | null): Promise<ShopProductPage> {
    if (!this.gateway) return { kind: 'not-connected' };
    const connection = await this.repo.find(userId, PROVIDER);
    if (!connection) return { kind: 'not-connected' };
    if (connection.refreshTokenExpiresAt <= this.now()) return { kind: 'reconnect' };

    try {
      const accessToken = await this.accessToken(this.gateway, connection);
      const page = await this.gateway.listProducts(accessToken, connection.shopCipher, pageToken);
      return {
        kind: 'page',
        products: page.products.map((p) => ({ productId: p.productId, updatedAt: p.updatedAt?.toISOString() ?? null })),
        nextPageToken: page.nextPageToken,
      };
    } catch (error) {
      if (error instanceof GatewayError && error.problem === 'unauthorized') return { kind: 'reconnect' };
      this.logger.warn({ err: error }, 'TikTok Shop product list failed');
      return { kind: 'unavailable' };
    }
  }

  /** A live access token, refreshed (and stored) shortly before it would expire. */
  private async accessToken(gateway: ShopGateway, connection: ShopConnectionRecord): Promise<string> {
    if (!needsRefresh(connection.accessTokenExpiresAt, this.now())) return this.cipher.decrypt(connection.accessTokenEnc);
    const tokens = await gateway.refresh(this.cipher.decrypt(connection.refreshTokenEnc));
    await this.repo.updateTokens(connection.id, {
      accessTokenEnc: this.cipher.encrypt(tokens.accessToken),
      accessTokenExpiresAt: tokens.accessTokenExpiresAt,
      refreshTokenEnc: this.cipher.encrypt(tokens.refreshToken),
      refreshTokenExpiresAt: tokens.refreshTokenExpiresAt,
    });
    return tokens.accessToken;
  }

  /** Downloads in parallel and keeps the usable ones, in the shop's order. */
  private async images(gateway: ShopGateway, urls: string[]): Promise<ShopProductImage[]> {
    const results = await Promise.all(
      urls.map(async (url) => {
        try {
          const image = await gateway.image(url);
          if (!image) return null;
          const info = await inspectImage(Buffer.from(image.data));
          return { data: image.data, contentType: info.mimeType, width: info.width, height: info.height };
        } catch {
          return null;
        }
      }),
    );
    return results.filter((r): r is ShopProductImage => r !== null);
  }

  private back(returnTo: string, outcome: ConnectOutcome): string {
    const url = new URL(returnTo, this.options.appUrl);
    url.searchParams.set('shop', outcome);
    return url.toString();
  }
}
