import { createHmac } from 'node:crypto';
import {
  GatewayError,
  type AuthorizedShop,
  type GrantedTokens,
  type ProviderProduct,
  type ProviderProductPage,
  type ShopGateway,
} from '../domain/ports';

/**
 * TikTok Shop Open API (version 202309), the only place that knows its URLs, signing and payload
 * shapes. Sources: TikTok's own sample server (github.com/tiktok/ttspc-server-sample: sign.ts,
 * ttsApi.ts, ssa_types.ts) and the EcomPHP SDK; Partner Center docs aren't machine-readable.
 * VERIFY against a development shop before going live: error codes and the share-link product id.
 */
const AUTHORIZE_URL = 'https://services.tiktokshop.com/open/authorize';
const AUTH_HOST = 'https://auth.tiktok-shops.com';
const API_HOST = 'https://open-api.tiktokglobalshop.com';
const TIMEOUT_MS = 15_000;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const IMAGE_HOST_SUFFIXES = ['.tiktokcdn.com', '.tiktokcdn-eu.com', '.tiktokcdn-us.com', '.ibyteimg.com', '.tiktokshopcdn.com'];
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
/** Products per search page (TikTok allows 1–100). */
export const SEARCH_PAGE_SIZE = 50;

type Fetch = typeof fetch;

interface Envelope<T> {
  code: number;
  message: string;
  request_id?: string;
  data?: T;
}

interface TokenData {
  access_token: string;
  access_token_expire_in?: number;
  access_token_expires_in?: number;
  refresh_token: string;
  refresh_token_expire_in?: number;
  refresh_token_expires_in?: number;
  open_id?: string;
}

interface ProductData {
  id: string;
  title: string;
  description?: string;
  brand?: { name?: string } | null;
  main_images?: { urls?: string[] }[];
  skus?: { price?: { currency?: string; sale_price?: string; tax_exclusive_price?: string } }[];
}

interface SearchData {
  products?: { id: string; status?: string; update_time?: number }[];
  next_page_token?: string;
  total_count?: number;
}

/**
 * The signature TikTok expects: every query parameter except `sign`/`access_token`, sorted by key,
 * concatenated as key+value, prefixed with the path, followed by the JSON body (not for
 * multipart), wrapped in the app secret, HMAC-SHA256 with the app secret, lowercase hex.
 */
export function signRequest(path: string, query: Record<string, string>, body: string, appSecret: string): string {
  const params = Object.keys(query)
    .filter((key) => key !== 'sign' && key !== 'access_token')
    .sort()
    .map((key) => `${key}${query[key]}`)
    .join('');
  const base = `${appSecret}${path}${params}${body}${appSecret}`;
  return createHmac('sha256', appSecret).update(base).digest('hex');
}

export class TikTokShopGateway implements ShopGateway {
  readonly provider = 'tiktok-shop' as const;
  readonly demo = false;

  constructor(
    private readonly app: { appKey: string; appSecret: string; serviceId: string },
    private readonly fetchFn: Fetch = fetch,
    private readonly now: () => number = Date.now,
  ) {}

  authorizeUrl(state: string): string {
    const url = new URL(AUTHORIZE_URL);
    url.searchParams.set('service_id', this.app.serviceId);
    url.searchParams.set('state', state);
    return url.toString();
  }

  exchangeCode(code: string): Promise<GrantedTokens> {
    return this.token('/api/v2/token/get', { auth_code: code, grant_type: 'authorized_code' });
  }

  refresh(refreshToken: string): Promise<GrantedTokens> {
    return this.token('/api/v2/token/refresh', { refresh_token: refreshToken, grant_type: 'refresh_token' });
  }

  async authorizedShops(accessToken: string): Promise<AuthorizedShop[]> {
    const data = await this.call<{ shops?: { id: string; name: string; region: string; cipher: string }[] }>(
      '/authorization/202309/shops',
      accessToken,
      {},
    );
    return (data.shops ?? []).map((s) => ({ shopId: s.id, name: s.name, region: s.region, cipher: s.cipher }));
  }

  async product(accessToken: string, shopCipher: string, productId: string): Promise<ProviderProduct> {
    if (!/^\d{6,25}$/.test(productId)) throw new GatewayError('not-found', 'Not a TikTok Shop product id');
    const data = await this.call<ProductData>(`/product/202309/products/${productId}`, accessToken, { shop_cipher: shopCipher });
    return {
      productId: data.id,
      title: data.title,
      descriptionHtml: data.description ?? null,
      brand: data.brand?.name?.trim() || null,
      imageUrls: (data.main_images ?? []).map((image) => image.urls?.[0]).filter((url): url is string => Boolean(url)),
      // sale_price is the regular price shown before any promotion (discounts live in the Promotion API).
      prices: (data.skus ?? []).map((sku) => ({ listPrice: sku.price?.sale_price ?? null, currentPrice: null, currency: sku.price?.currency ?? null })),
    };
  }

  async listProducts(accessToken: string, shopCipher: string, pageToken: string | null): Promise<ProviderProductPage> {
    // VERIFY: status value "ACTIVATE" (live products) and the `next_page_token`/`update_time` names.
    const params: Record<string, string> = { shop_cipher: shopCipher, page_size: String(SEARCH_PAGE_SIZE) };
    if (pageToken) params.page_token = pageToken;
    const data = await this.call<SearchData>('/product/202309/products/search', accessToken, params, { status: 'ACTIVATE' });
    return {
      products: (data.products ?? [])
        .filter((p) => typeof p.id === 'string' && /^\d{6,25}$/.test(p.id))
        .map((p) => ({ productId: p.id, updatedAt: typeof p.update_time === 'number' ? new Date(p.update_time * 1000) : null })),
      nextPageToken: data.next_page_token || null,
    };
  }

  async image(url: string): Promise<{ data: Uint8Array; contentType: string } | null> {
    if (!isImageCdn(url)) return null;
    const response = await this.fetchFn(url, { signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'error' }).catch(() => null);
    const contentType = response?.headers.get('content-type')?.split(';')[0]?.trim() ?? '';
    if (!response?.ok || !IMAGE_TYPES.includes(contentType) || Number(response.headers.get('content-length') ?? 0) > MAX_IMAGE_BYTES) {
      await response?.body?.cancel();
      return null;
    }
    const data = new Uint8Array(await response.arrayBuffer());
    return data.length > MAX_IMAGE_BYTES ? null : { data, contentType };
  }

  private async token(path: string, params: Record<string, string>): Promise<GrantedTokens> {
    const url = new URL(path, AUTH_HOST);
    for (const [key, value] of Object.entries({ app_key: this.app.appKey, app_secret: this.app.appSecret, ...params })) {
      url.searchParams.set(key, value);
    }
    const data = await this.read<TokenData>(await this.send(url, {}));
    const accessExpiry = data.access_token_expire_in ?? data.access_token_expires_in;
    const refreshExpiry = data.refresh_token_expire_in ?? data.refresh_token_expires_in;
    if (!data.access_token || !data.refresh_token || !accessExpiry || !refreshExpiry) {
      throw new GatewayError('unavailable', 'Incomplete token answer from TikTok Shop');
    }
    return {
      sellerId: data.open_id ?? '',
      accessToken: data.access_token,
      // Absolute Unix seconds, not durations.
      accessTokenExpiresAt: new Date(accessExpiry * 1000),
      refreshToken: data.refresh_token,
      refreshTokenExpiresAt: new Date(refreshExpiry * 1000),
    };
  }

  /** A signed call on the Open API: GET without a body, POST with a JSON body (signed too). */
  private async call<T>(path: string, accessToken: string, params: Record<string, string>, body?: object): Promise<T> {
    const json = body === undefined ? '' : JSON.stringify(body);
    const query: Record<string, string> = { app_key: this.app.appKey, timestamp: String(Math.floor(this.now() / 1000)), ...params };
    query.sign = signRequest(path, query, json, this.app.appSecret);
    const url = new URL(path, API_HOST);
    for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
    const headers = { 'x-tts-access-token': accessToken, 'content-type': 'application/json' };
    return this.read<T>(await this.send(url, headers, body === undefined ? undefined : json));
  }

  private async send(url: URL, headers: Record<string, string>, body?: string): Promise<Response> {
    try {
      return await this.fetchFn(url, {
        method: body === undefined ? 'GET' : 'POST',
        headers,
        body,
        signal: AbortSignal.timeout(TIMEOUT_MS),
        redirect: 'error',
      });
    } catch (error) {
      throw new GatewayError('unavailable', `TikTok Shop unreachable: ${String(error)}`);
    }
  }

  private async read<T>(response: Response): Promise<T> {
    if (response.status === 401 || response.status === 403) throw new GatewayError('unauthorized', `TikTok Shop answered ${response.status}`);
    if (response.status === 404) throw new GatewayError('not-found', 'TikTok Shop answered 404');
    const body = (await response.json().catch(() => null)) as Envelope<T> | null;
    if (!body) throw new GatewayError('unavailable', `TikTok Shop answered ${response.status} without JSON`);
    if (body.code === 0 && body.data !== undefined) return body.data;
    throw new GatewayError(problemOf(body), `TikTok Shop error ${body.code}: ${body.message} (${body.request_id ?? '-'})`);
  }
}

/** Error codes aren't documented machine-readably; the messages are stable enough to classify. */
function problemOf(body: { code: number; message: string }): 'not-found' | 'unauthorized' | 'unavailable' {
  const message = body.message.toLowerCase();
  if (/access.?token|refresh.?token|unauthori[sz]ed|authori[sz]ation (is )?(expired|revoked|invalid)|token (is )?(expired|invalid)/.test(message)) {
    return 'unauthorized';
  }
  if (/not (exist|found)|does ?n[o']t exist|product.*(deleted|invalid)/.test(message)) return 'not-found';
  return 'unavailable';
}

function isImageCdn(value: string): boolean {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    return url.protocol === 'https:' && !url.port && IMAGE_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
  } catch {
    return false;
  }
}
