/** Shop connections with fakes: no database, no network, no TikTok. */
import { createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { solidPng } from '@ellie/ai-providers';
import { createLogger } from '@ellie/observability';
import { StartConnectInput } from '../contracts';
import { GatewayError, type ShopConnectionRecord, type ShopConnectionRepository, type ShopGateway } from '../domain/ports';
import { htmlToText, needsRefresh, regularPriceCents, toCents } from '../domain/product-mapping';
import { DemoShopGateway } from '../server/demo-shop-gateway';
import { AesTokenCipher, HmacStateSigner } from '../server/secrets';
import { ShopConnectionsService } from '../server/shop-connections-service';
import { TikTokShopGateway, signRequest } from '../server/tiktok-shop-gateway';

const SECRET = 'test-secret-with-enough-length-0123456789';
const APP_URL = 'http://localhost:3000';
const DAY = 24 * 60 * 60 * 1000;

describe('product mapping', () => {
  it('takes the regular price, never the sale price, lowest over the euro variants', () => {
    expect(
      regularPriceCents([
        { listPrice: '24.95', currentPrice: '17.96', currency: 'EUR' },
        { listPrice: '29.95', currentPrice: '29.95', currency: 'EUR' },
      ]),
    ).toBe(2495);
    expect(regularPriceCents([{ listPrice: null, currentPrice: '19,95', currency: 'eur' }])).toBe(1995);
    expect(regularPriceCents([{ listPrice: '24.95', currentPrice: null, currency: 'USD' }])).toBeNull();
    expect(regularPriceCents([])).toBeNull();
  });

  it('reads decimal strings as cents', () => {
    expect(toCents('24')).toBe(2400);
    expect(toCents('24.9')).toBe(2490);
    expect(toCents('0')).toBeNull();
    expect(toCents('abc')).toBeNull();
    expect(toCents('99999999')).toBeNull();
  });

  it('turns an HTML description into plain text', () => {
    expect(htmlToText('<p>Light <b>serum</b>.</p><ul><li>Glass bottle</li><li>Vegan &amp; fragrance-free</li></ul><script>x()</script>')).toBe(
      'Light serum .\n• Glass bottle\n• Vegan & fragrance-free',
    );
    expect(htmlToText('&amp;lt;b&amp;gt;')).toBe('&lt;b&gt;');
    expect(htmlToText('<p> </p>')).toBeNull();
  });

  it('refreshes a little before the access token runs out', () => {
    const now = new Date('2026-12-05T12:00:00Z');
    expect(needsRefresh(new Date(now.getTime() + 5 * 60_000), now)).toBe(true);
    expect(needsRefresh(new Date(now.getTime() + DAY), now)).toBe(false);
  });
});

describe('secrets', () => {
  it('encrypts tokens so only the same secret reads them', () => {
    const cipher = new AesTokenCipher(SECRET);
    const sealed = cipher.encrypt('access-token-123');
    expect(sealed).not.toContain('access-token-123');
    expect(cipher.encrypt('access-token-123')).not.toBe(sealed);
    expect(cipher.decrypt(sealed)).toBe('access-token-123');
    expect(() => new AesTokenCipher('another-secret-with-enough-length-xyz').decrypt(sealed)).toThrow();
  });

  it('signs OAuth state, refusing tampering and old states', () => {
    let now = 1_000_000;
    const signer = new HmacStateSigner(SECRET, () => now);
    const state = signer.sign({ userId: 'user-1', returnTo: '/products/new' });
    expect(signer.verify(state)).toEqual({ userId: 'user-1', returnTo: '/products/new' });

    const [body, mac] = state.split('.');
    const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body!, 'base64url').toString()), u: 'user-2' })).toString('base64url');
    expect(signer.verify(`${forged}.${mac}`)).toBeNull();
    expect(signer.verify('garbage')).toBeNull();

    now += 16 * 60 * 1000;
    expect(signer.verify(state)).toBeNull();
  });

  it('only returns to a path inside the app', () => {
    expect(StartConnectInput.safeParse({ returnTo: '/products/0b9d-12' }).success).toBe(true);
    expect(StartConnectInput.safeParse({ returnTo: '//evil' }).success).toBe(false);
    expect(StartConnectInput.safeParse({ returnTo: 'https://evil.example' }).success).toBe(false);
  });
});

class MemoryRepo implements ShopConnectionRepository {
  rows = new Map<string, ShopConnectionRecord>();
  async find(userId: string) {
    return this.rows.get(userId) ?? null;
  }
  async upsert(record: Omit<ShopConnectionRecord, 'createdAt'>) {
    const row = { ...record, createdAt: new Date() };
    this.rows.set(record.userId, row);
    return row;
  }
  async updateTokens(id: string, tokens: Partial<ShopConnectionRecord>) {
    for (const [key, row] of this.rows) if (row.id === id) this.rows.set(key, { ...row, ...tokens });
  }
  async delete(userId: string) {
    return this.rows.delete(userId);
  }
}

function setup(gateway: ShopGateway | null = new DemoShopGateway(APP_URL)) {
  const repo = new MemoryRepo();
  const cipher = new AesTokenCipher(SECRET);
  const states = new HmacStateSigner(SECRET);
  const service = new ShopConnectionsService(repo, gateway, cipher, states, createLogger({ service: 'test', level: 'silent' }), { appUrl: APP_URL });
  return { repo, cipher, states, service };
}

/** Runs the demo OAuth round trip for a user. */
async function connect(service: ShopConnectionsService, userId = 'user-1') {
  const { url } = service.start(userId, '/products/new');
  const back = new URL(url);
  return service.callback(userId, { code: back.searchParams.get('code')!, state: back.searchParams.get('state')! });
}

describe('ShopConnectionsService', () => {
  it('connects through the (demo) consent round trip and stores the tokens encrypted', async () => {
    const { service, repo, cipher } = setup();
    expect((await service.overview('user-1')).tiktokShop).toEqual({ available: true, demo: true, connection: null });

    expect(await connect(service)).toBe(`${APP_URL}/products/new?shop=connected`);
    const row = repo.rows.get('user-1')!;
    expect(row.accessTokenEnc).not.toContain('demo-access-token');
    expect(cipher.decrypt(row.accessTokenEnc)).toBe('demo-access-token');
    expect((await service.overview('user-1')).tiktokShop.connection).toMatchObject({ shopName: 'Demo Shop (test)', needsReconnect: false });

    await service.disconnect('user-1');
    expect(repo.rows.size).toBe(0);
  });

  it('never applies a state that belongs to someone else, and reports a cancelled consent', async () => {
    const { service, repo } = setup();
    const { url } = service.start('user-1', '/products/new');
    const state = new URL(url).searchParams.get('state')!;
    expect(await service.callback('user-2', { code: 'demo-code', state })).toBe(`${APP_URL}/products/new?shop=failed`);
    expect(await service.callback('user-1', { state, error: 'access_denied' })).toBe(`${APP_URL}/products/new?shop=cancelled`);
    expect(repo.rows.size).toBe(0);
  });

  it('is off without a gateway (production without app keys)', async () => {
    const { service } = setup(null);
    expect((await service.overview('user-1')).tiktokShop).toEqual({ available: false, demo: false, connection: null });
    expect(() => service.start('user-1', '/products/new')).toThrow(/isn’t set up/);
    expect(await service.findProduct('user-1', '123456789', { maxImages: 4 })).toEqual({ kind: 'not-connected' });
  });

  it('reads the seller’s product: regular price, plain description, photos up to the limit', async () => {
    const { service } = setup();
    expect(await service.findProduct('user-1', '1729384756102938', { maxImages: 4 })).toEqual({ kind: 'not-connected' });
    await connect(service);
    const lookup = await service.findProduct('user-1', '1729384756102938', { maxImages: 2 });
    expect(lookup.kind).toBe('found');
    if (lookup.kind !== 'found') return;
    expect(lookup.product).toMatchObject({ productId: '1729384756102938', brand: 'Demo Skin', regularPriceCents: 2495 });
    expect(lookup.product.description).toContain('15% vitamine C');
    expect(lookup.product.description).not.toContain('<');
    expect(lookup.product.images.map((i) => [i.width, i.contentType])).toEqual([
      [1000, 'image/png'],
      [1000, 'image/png'],
    ]);
  });

  it('refreshes an access token that is about to run out, and stores the new one', async () => {
    const demo = new DemoShopGateway(APP_URL);
    const refresh = vi.spyOn(demo, 'refresh');
    const { service, repo, cipher } = setup(demo);
    await connect(service);
    const row = repo.rows.get('user-1')!;
    repo.rows.set('user-1', { ...row, accessTokenExpiresAt: new Date(Date.now() + 60_000), accessTokenEnc: cipher.encrypt('old') });
    expect((await service.findProduct('user-1', '1729384756102938', { maxImages: 1 })).kind).toBe('found');
    expect(refresh).toHaveBeenCalledWith('demo-refresh-token');
    expect(cipher.decrypt(repo.rows.get('user-1')!.accessTokenEnc)).toBe('demo-access-token');
  });

  it('maps gateway problems to what the seller can do about them', async () => {
    const demo = new DemoShopGateway(APP_URL);
    const { service, repo } = setup(demo);
    await connect(service);
    const product = vi.spyOn(demo, 'product');

    product.mockRejectedValueOnce(new GatewayError('not-found', 'nope'));
    expect(await service.findProduct('user-1', '1', { maxImages: 1 })).toEqual({ kind: 'not-in-shop' });
    product.mockRejectedValueOnce(new GatewayError('unauthorized', 'revoked'));
    expect(await service.findProduct('user-1', '1', { maxImages: 1 })).toEqual({ kind: 'reconnect' });
    product.mockRejectedValueOnce(new Error('boom'));
    expect(await service.findProduct('user-1', '1', { maxImages: 1 })).toEqual({ kind: 'unavailable' });

    const row = repo.rows.get('user-1')!;
    repo.rows.set('user-1', { ...row, refreshTokenExpiresAt: new Date(Date.now() - 1000) });
    expect(await service.findProduct('user-1', '1', { maxImages: 1 })).toEqual({ kind: 'reconnect' });
    expect((await service.overview('user-1')).tiktokShop.connection?.needsReconnect).toBe(true);
  });
});

describe('TikTokShopGateway', () => {
  const app = { appKey: 'key123', appSecret: 'secret456', serviceId: 'svc789' };
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  it('signs: secret + path + sorted params (without sign/access_token) + body + secret, HMAC-SHA256 hex', () => {
    const query = { timestamp: '1700000000', app_key: 'key123', shop_cipher: 'C1', access_token: 'x', sign: 'old' };
    const base = 'secret456/product/202309/products/1app_keykey123shop_cipherC1timestamp1700000000secret456';
    expect(signRequest('/product/202309/products/1', query, '', 'secret456')).toBe(createHmac('sha256', 'secret456').update(base).digest('hex'));
  });

  it('sends the consent screen the service id and state', () => {
    const url = new URL(new TikTokShopGateway(app).authorizeUrl('st'));
    expect(url.origin + url.pathname).toBe('https://services.tiktokshop.com/open/authorize');
    expect(Object.fromEntries(url.searchParams)).toEqual({ service_id: 'svc789', state: 'st' });
  });

  it('exchanges the code; expiry fields are absolute seconds', async () => {
    const fetchFn = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
      json({ code: 0, message: 'success', data: { access_token: 'A', access_token_expire_in: 1_800_000_000, refresh_token: 'R', refresh_token_expire_in: 1_900_000_000, open_id: 'seller' } }),
    );
    const tokens = await new TikTokShopGateway(app, fetchFn as typeof fetch).exchangeCode('CODE');
    expect(tokens).toEqual({
      sellerId: 'seller',
      accessToken: 'A',
      accessTokenExpiresAt: new Date(1_800_000_000_000),
      refreshToken: 'R',
      refreshTokenExpiresAt: new Date(1_900_000_000_000),
    });
    const url = new URL(String(fetchFn.mock.calls[0]![0]));
    expect(url.origin + url.pathname).toBe('https://auth.tiktok-shops.com/api/v2/token/get');
    expect(url.searchParams.get('grant_type')).toBe('authorized_code');
    expect(url.searchParams.get('auth_code')).toBe('CODE');
  });

  it('reads a product with a signed call: sale_price is the regular price', async () => {
    const fetchFn = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
      json({
        code: 0,
        message: 'success',
        data: {
          id: '1729384756102938',
          title: 'Glow Serum',
          description: '<p>Serum</p>',
          brand: { name: 'Lumi ' },
          main_images: [{ urls: ['https://p16-oec-eu.ibyteimg.com/a.jpg'] }, { urls: [] }],
          skus: [{ price: { currency: 'EUR', sale_price: '24.95', tax_exclusive_price: '20.62' } }],
        },
      }),
    );
    const gateway = new TikTokShopGateway(app, fetchFn as typeof fetch, () => 1_700_000_000_000);
    const product = await gateway.product('TOKEN', 'CIPHER', '1729384756102938');
    expect(product).toEqual({
      productId: '1729384756102938',
      title: 'Glow Serum',
      descriptionHtml: '<p>Serum</p>',
      brand: 'Lumi',
      imageUrls: ['https://p16-oec-eu.ibyteimg.com/a.jpg'],
      prices: [{ listPrice: '24.95', currentPrice: null, currency: 'EUR' }],
    });
    const [url, init] = fetchFn.mock.calls[0]!;
    const sent = new URL(String(url));
    expect(sent.origin + sent.pathname).toBe('https://open-api.tiktokglobalshop.com/product/202309/products/1729384756102938');
    const query = Object.fromEntries(sent.searchParams);
    expect(query).toMatchObject({ app_key: 'key123', timestamp: '1700000000', shop_cipher: 'CIPHER' });
    expect(query.sign).toBe(signRequest(sent.pathname, query, '', 'secret456'));
    expect((init!.headers as Record<string, string>)['x-tts-access-token']).toBe('TOKEN');
  });

  it('classifies errors and refuses odd product ids and foreign image hosts', async () => {
    const answer = (body: unknown, status = 200) => new TikTokShopGateway(app, (async () => json(body, status)) as typeof fetch);
    await expect(answer({ code: 12052048, message: 'Product does not exist' }).product('T', 'C', '123456789')).rejects.toMatchObject({ problem: 'not-found' });
    await expect(answer({ code: 105002, message: 'Access token is expired' }).product('T', 'C', '123456789')).rejects.toMatchObject({ problem: 'unauthorized' });
    await expect(answer({}, 401).product('T', 'C', '123456789')).rejects.toMatchObject({ problem: 'unauthorized' });
    await expect(answer({ code: 36009004, message: 'Internal error' }).product('T', 'C', '123456789')).rejects.toMatchObject({ problem: 'unavailable' });
    await expect(answer({}).product('T', 'C', '../shops')).rejects.toMatchObject({ problem: 'not-found' });

    const fetchFn = vi.fn(async () => new Response(new Uint8Array(solidPng(10, 10, [0, 0, 0])), { headers: { 'content-type': 'image/png' } }));
    const gateway = new TikTokShopGateway(app, fetchFn as unknown as typeof fetch);
    expect(await gateway.image('https://evil.example/a.png')).toBeNull();
    expect(await gateway.image('http://p16.ibyteimg.com/a.png')).toBeNull();
    expect(fetchFn).not.toHaveBeenCalled();
    expect(await gateway.image('https://p16.ibyteimg.com/a.png')).toMatchObject({ contentType: 'image/png' });
  });
});
