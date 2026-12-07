import { describe, expect, it } from 'vitest';
import { readShowcase } from '../src/showcase/reader';
import { SHOWCASE_PAGE_SIZE, parseShowcasePage, priceCents } from '../src/showcase/source';

/** The shape TikTok Studio's showcase list answered with (captured 2026-12-07, values made up). */
function row(id: string, overrides: Record<string, unknown> = {}) {
  const image = (name: string) => ({
    uri: `tos-alisg-i-aphluv4xwc-sg/${name}`,
    url_list: [`https://p16-oec-general.tiktokcdn-eu.com/tos-alisg-i-aphluv4xwc-sg/${name}~tplv-aphluv4xwc-resize-jpeg:300:300.jpeg?dr=1&t=2`],
    thumb_uri: name,
    thumb_url_list: [],
    height: 300,
    width: 300,
  });
  return {
    product_id: id,
    title: 'Mary Jane-schoenen met ronde neus en blokhak',
    format_available_price: '€ 32,97',
    seller_info: { seller_id: '1', shop_name: 'Shoe Shop' },
    cover: image('cover'),
    images: [image('a'), image('b')],
    source: 'Affiliate',
    stock_status: 1,
    review_status: 1,
    is_hide: false,
    affiliate_info: { commission_rate: 1000 },
    ...overrides,
  };
}

describe('showcase list', () => {
  it('turns TikTok’s rows into products: id, title, shop, price in cents and every photo', () => {
    const page = parseShowcasePage({ code: 0, message: 'success', data: { products: [row('1729971075215759363')] } });
    expect(page).toEqual({
      kind: 'page',
      rows: 1,
      products: [
        {
          productId: '1729971075215759363',
          title: 'Mary Jane-schoenen met ronde neus en blokhak',
          priceCents: 3297,
          shopName: 'Shoe Shop',
          images: [
            { uri: 'tos-alisg-i-aphluv4xwc-sg/a', url: expect.stringContaining('tiktokcdn-eu.com') },
            { uri: 'tos-alisg-i-aphluv4xwc-sg/b', url: expect.stringContaining('tiktokcdn-eu.com') },
          ],
        },
      ],
    });
  });

  it('skips hidden rows and rows without id or photos, and uses the cover when there are no images', () => {
    const page = parseShowcasePage({
      code: 0,
      data: { products: [row('1', { is_hide: true }), row('x1'), row('1729000000000000002', { images: [], cover: null }), row('1729000000000000003', { images: [] })] },
    });
    expect(page.kind === 'page' && page.products.map((p) => [p.productId, p.images.length])).toEqual([['1729000000000000003', 1]]);
  });

  it('reads prices the way TikTok writes them', () => {
    expect(priceCents('€ 32,97')).toBe(3297);
    expect(priceCents('€1.299,00')).toBe(129900);
    expect(priceCents('€ 9')).toBe(900);
    expect(priceCents('€ 4,5')).toBe(450);
    expect(priceCents(null)).toBeNull();
  });

  it('reports a refused list (e.g. signed out) instead of an empty showcase', () => {
    expect(parseShowcasePage({ code: 10001, message: 'not login' })).toEqual({ kind: 'error', message: 'TikTok refused the showcase list (not login)' });
  });

  it('pages until a short page, with the user’s own session', async () => {
    const asked: string[] = [];
    const full = Array.from({ length: SHOWCASE_PAGE_SIZE }, (_, i) => row(String(1729000000000000000n + BigInt(i))));
    const fetchFn = (async (url: string, init: RequestInit) => {
      asked.push(url);
      expect(init.credentials).toBe('include');
      const offset = Number(new URL(url).searchParams.get('offset'));
      return new Response(JSON.stringify({ code: 0, data: { products: offset === 0 ? full : [row('1729999999999999999')] } }));
    }) as unknown as typeof fetch;
    const read = await readShowcase(fetchFn, async () => undefined);
    expect(read.ok && read.products.length).toBe(SHOWCASE_PAGE_SIZE + 1);
    expect(asked).toHaveLength(2);
    expect(asked[1]).toContain(`offset=${SHOWCASE_PAGE_SIZE}`);
  });
});
