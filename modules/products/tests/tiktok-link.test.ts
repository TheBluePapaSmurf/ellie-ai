import { describe, expect, it, vi } from 'vitest';
import { firstUrl, isTikTokUrl, previewFromHtml, previewFromUrl, productIdOf, safeImageUrl } from '../domain/tiktok-link';
import { TikTokLinkReader } from '../server/tiktok-link-reader';

const IMAGE = 'https://p16-oec-eu-common-no.tiktokcdn-eu.com/tos-no1a/abc~tplv-x-resize-webp:260:260.webp?dr=1&t=2';
const ogInfo = encodeURIComponent(JSON.stringify({ title: 'BRAND Sneaker Triple White – Mesh, Gift Idea, AB123', image: IMAGE }));
const SHARE = 'https://vm.tiktok.com/ZGabc123/';
const PRODUCT = `https://www.tiktok.com/view/product/1730012640608099168?_svg=2&og_info=${ogInfo}&utm_source=copy`;
const PAGE = '<html><head><meta property="og:title" content="BRAND Sneaker &amp; Co"><meta property="og:image" content="' + IMAGE + '"></head></html>';

describe('TikTok link helpers', () => {
  it('finds the first link in pasted text', () => {
    expect(firstUrl('Kijk: https://vm.tiktok.com/ZGabc123/, mooi!')).toBe('https://vm.tiktok.com/ZGabc123/');
    expect(firstUrl('geen link')).toBeNull();
  });

  it('accepts only https TikTok hosts', () => {
    expect(isTikTokUrl(SHARE)).toBe(true);
    expect(isTikTokUrl('https://shop.tiktok.com/nl/pdp/123456789')).toBe(true);
    expect(isTikTokUrl('http://vm.tiktok.com/x')).toBe(false);
    expect(isTikTokUrl('https://tiktok.com.evil.example/x')).toBe(false);
    expect(isTikTokUrl('https://vm.tiktok.com:8443/x')).toBe(false);
    expect(isTikTokUrl('https://169.254.169.254/')).toBe(false);
  });

  it('reads product ids from product pages only', () => {
    expect(productIdOf(PRODUCT)).toBe('1730012640608099168');
    expect(productIdOf('https://shop.tiktok.com/nl/pdp/sneaker-white/1730012640608099168')).toBe('1730012640608099168');
    expect(productIdOf('https://www.tiktok.com/@shop/video/7400000000000000000')).toBeNull();
  });

  it('reads TikTok’s preview data from a share redirect and asks for a large photo', () => {
    expect(previewFromUrl(PRODUCT)).toEqual({
      title: 'BRAND Sneaker Triple White – Mesh, Gift Idea, AB123',
      imageUrl: 'https://p16-oec-eu-common-no.tiktokcdn-eu.com/tos-no1a/abc~tplv-x-resize-webp:1200:1200.webp',
    });
    expect(previewFromUrl('https://www.tiktok.com/view/product/123456789')).toBeNull();
  });

  it('reads og tags from a page, but not from a bot check', () => {
    expect(previewFromHtml(PAGE)?.title).toBe('BRAND Sneaker & Co');
    expect(previewFromHtml('<title>Security Check</title><meta property="og:title" content="Security Check">')).toBeNull();
    expect(previewFromHtml('<html></html>')).toBeNull();
  });

  it('only loads images from TikTok’s image CDN', () => {
    expect(safeImageUrl('https://evil.example/a.webp')).toBeNull();
    expect(safeImageUrl('http://p16.tiktokcdn.com/a.webp')).toBeNull();
    expect(safeImageUrl('https://p16-sign.tiktokcdn-us.com/obj/a.jpeg')).toBe('https://p16-sign.tiktokcdn-us.com/obj/a.jpeg');
  });
});

function respond(status: number, init: { location?: string; body?: string | Uint8Array<ArrayBuffer>; type?: string } = {}) {
  const headers = new Headers();
  if (init.location) headers.set('location', init.location);
  if (init.type) headers.set('content-type', init.type);
  return new Response(status >= 300 && status < 400 ? null : (init.body ?? ''), { status, headers });
}

describe('TikTokLinkReader', () => {
  it('follows the share redirect and takes the preview without loading the page', async () => {
    const fetchFn = vi.fn(async (url: string | URL | Request, _init?: RequestInit) => {
      if (String(url) === SHARE) return respond(301, { location: PRODUCT });
      if (String(url).includes('tiktokcdn')) return respond(200, { body: new Uint8Array([1, 2, 3]), type: 'image/webp' });
      throw new Error(`unexpected ${String(url)}`);
    });
    const result = await new TikTokLinkReader(fetchFn as typeof fetch).read(SHARE);
    expect(result).toMatchObject({ kind: 'product', productId: expect.stringMatching(/^\d+$/), title: 'BRAND Sneaker Triple White – Mesh, Gift Idea, AB123', photo: { contentType: 'image/webp' } });
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(fetchFn.mock.calls[0]![1]).toMatchObject({ redirect: 'manual', headers: { 'user-agent': expect.stringContaining('EllieLinkPreview') } });
  });

  it('falls back to the og tags of the product page', async () => {
    const page = 'https://www.tiktok.com/view/product/1730012640608099168';
    const fetchFn = vi.fn(async (url: string | URL | Request) => {
      if (String(url) === SHARE) return respond(302, { location: page });
      if (String(url) === page) return respond(200, { body: PAGE, type: 'text/html' });
      return respond(404);
    });
    const result = await new TikTokLinkReader(fetchFn as typeof fetch).read(SHARE);
    expect(result).toEqual({ kind: 'product', productId: '1730012640608099168', title: 'BRAND Sneaker & Co', photo: null });
  });

  it('never follows a redirect off TikTok', async () => {
    const fetchFn = vi.fn(async () => respond(301, { location: 'https://evil.example/view/product/123456789' }));
    expect(await new TikTokLinkReader(fetchFn as typeof fetch).read(SHARE)).toEqual({ kind: 'unreadable' });
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('says when a link is not a product, and stops at a bot check', async () => {
    const video = 'https://www.tiktok.com/@shop/video/7400000000000000000';
    const toVideo = vi.fn(async (url: string | URL | Request) => (String(url) === SHARE ? respond(301, { location: video }) : respond(200, { body: PAGE })));
    expect(await new TikTokLinkReader(toVideo as typeof fetch).read(SHARE)).toEqual({ kind: 'not-a-product' });

    const page = 'https://www.tiktok.com/view/product/1730012640608099168';
    const check = vi.fn(async (url: string | URL | Request) =>
      String(url) === SHARE ? respond(301, { location: page }) : respond(200, { body: '<title>Security Check</title>' }),
    );
    // The product id still counts: a connected shop can answer without TikTok's preview.
    expect(await new TikTokLinkReader(check as typeof fetch).read(SHARE)).toEqual({ kind: 'product', productId: '1730012640608099168', title: null, photo: null });
  });

  it('treats network failures as unreadable', async () => {
    const fetchFn = vi.fn(async () => {
      throw new Error('offline');
    });
    expect(await new TikTokLinkReader(fetchFn as typeof fetch).read(SHARE)).toEqual({ kind: 'unreadable' });
  });
});
