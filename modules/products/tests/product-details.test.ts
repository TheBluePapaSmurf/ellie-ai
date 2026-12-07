/** Reading a shop page (TikTok link / pasted text / screenshots) with fakes; no database or network needed. */
import { describe, expect, it, vi } from 'vitest';
import { FakeTextAdapter, TextModelRegistry, solidPng, type TextGenerationRequest } from '@ellie/ai-providers';
import { AppError, ValidationError } from '@ellie/core';
import type { ModelSource, ModelSpec } from '@ellie/mod-models/contracts';
import { loadSeedModels } from '@ellie/mod-models/server';
import { ProductDetailsReaderV1 } from '@ellie/mod-prompt-engine/server';
import { createLogger } from '@ellie/observability';
import { InMemoryStorage, type CachedUrlSigner } from '@ellie/storage';
import { ProductDetailsService } from '../api/product-details.service';
import { MAX_PRODUCT_IMAGES, ReadProductDetailsInput, onlyLinks } from '../contracts';
import type { ShopCatalog, ShopProductLookup } from '@ellie/mod-shop-connections/contracts';
import type { ShopLinkReader, ShopLinkResult } from '../domain/ports';

const textModel = loadSeedModels().find((m) => m.capabilities.includes('text'))! as ModelSpec;
const user = 'user-1';
const answer = { name: 'Glow Serum 30 ml', brand: 'Lumi Skin', description: 'A light vitamin C serum.', price: 24.95, currency: 'EUR' };

const product = (photo = true): ShopLinkResult => ({
  kind: 'product',
  productId: '1729384756102938',
  title: 'LUMI Glow Serum 30ml – Vitamine C, Cadeautip',
  photo: photo ? { data: solidPng(800, 800, [230, 200, 120]), contentType: 'image/png' } : null,
});

function setup(
  respond: (request: TextGenerationRequest) => unknown = () => answer,
  options: { models?: ModelSpec[]; link?: ShopLinkResult; shop?: ShopProductLookup } = {},
) {
  const models = options.models ?? [textModel];
  const storage = new InMemoryStorage();
  const spy = vi.fn(respond);
  const links = { read: vi.fn(async () => options.link ?? product()) } satisfies ShopLinkReader;
  const catalog = {
    findProduct: vi.fn(async () => options.shop ?? ({ kind: 'not-connected' } as const)),
    listProducts: vi.fn(async () => ({ kind: 'not-connected' }) as const),
  } satisfies ShopCatalog;
  const signer = { urlFor: async (key: string) => `signed://${key}` } as unknown as CachedUrlSigner;
  const service = new ProductDetailsService(
    storage,
    signer,
    { get: async () => models[0] ?? null, list: async () => models } as unknown as ModelSource,
    new TextModelRegistry([], new FakeTextAdapter(spy)),
    new ProductDetailsReaderV1(),
    links,
    catalog,
    createLogger({ service: 'test', level: 'silent' }),
  );
  return { storage, spy, service, links, catalog };
}

const input = (value: unknown) => ReadProductDetailsInput.parse(value);

describe('ReadProductDetailsInput', () => {
  it('needs text or a screenshot', () => {
    expect(ReadProductDetailsInput.safeParse({ text: '  ' }).success).toBe(false);
    expect(ReadProductDetailsInput.safeParse({ screenshots: ['uploads/u/1'] }).success).toBe(true);
  });

  it('takes a TikTok link in its own field, and refuses anything else there', () => {
    expect(ReadProductDetailsInput.safeParse({ link: 'https://vm.tiktok.com/ZSabc123/' }).success).toBe(true);
    const wrong = ReadProductDetailsInput.safeParse({ link: 'https://www.bol.com/nl/p/serum/123/' });
    expect(wrong.error?.issues[0]?.message).toMatch(/Paste a TikTok Shop link/);
  });

  it('accepts a TikTok link alone, but not another shop’s link', () => {
    expect(ReadProductDetailsInput.safeParse({ text: 'https://vt.tiktok.com/ZSabc123/' }).success).toBe(true);
    const result = ReadProductDetailsInput.safeParse({ text: 'https://www.bol.com/nl/p/serum/123/' });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toMatch(/Only TikTok Shop links/);
    expect(onlyLinks('https://shop.tiktok.com/x www.example.com')).toBe(true);
    expect(onlyLinks('Glow Serum https://shop.tiktok.com/x')).toBe(false);
    expect(onlyLinks('')).toBe(false);
  });
});

describe('ProductDetailsService', () => {
  it('reads pasted text into form fields', async () => {
    const { service, spy } = setup();
    const draft = await service.read(user, input({ text: 'Lumi Skin Glow Serum 30 ml €24,95' }));
    expect(draft).toEqual({ name: 'Glow Serum 30 ml', brand: 'Lumi Skin', description: 'A light vitamin C serum.', priceCents: 2495, photos: [], source: 'page', shopNotice: null, tiktokProductId: null });
    expect(spy.mock.calls[0]![0].prompt).toContain('Lumi Skin Glow Serum 30 ml €24,95');
    expect(spy.mock.calls[0]![0].images).toEqual([]);
  });

  it('sends own screenshots as images and removes the uploads afterwards', async () => {
    const { service, spy, storage } = setup();
    const key = 'uploads/user-1/shot';
    await storage.putObject(key, solidPng(900, 1600, [240, 240, 240]), { contentType: 'image/png' });
    await service.read(user, input({ screenshots: [key] }));
    const request = spy.mock.calls[0]![0];
    expect(request.images).toHaveLength(1);
    expect(request.images![0]!.mimeType).toBe('image/webp');
    expect(request.prompt).toContain('One screenshot');
    await vi.waitFor(() => expect(storage.getObject(key)).rejects.toThrow());
  });

  it('refuses someone else’s upload', async () => {
    const { service, spy } = setup();
    await expect(service.read(user, input({ screenshots: ['uploads/user-2/shot'] }))).rejects.toThrow(ValidationError);
    expect(spy).not.toHaveBeenCalled();
  });

  it('reports a missing screenshot as a validation error', async () => {
    const { service } = setup();
    await expect(service.read(user, input({ screenshots: ['uploads/user-1/gone'] }))).rejects.toThrow(/expired or is missing/);
  });

  it('retries one unusable answer quietly, then gives up with a friendly error', async () => {
    let calls = 0;
    const flaky = setup(() => (++calls === 1 ? { name: 'x' } : answer));
    expect((await flaky.service.read(user, input({ text: 'Glow Serum' }))).name).toBe('Glow Serum 30 ml');

    const broken = setup(() => ({ nope: true }));
    await expect(broken.service.read(user, input({ text: 'Glow Serum' }))).rejects.toThrow(/couldn’t be read right now/);
    expect(broken.spy).toHaveBeenCalledTimes(2);
  });

  it('says so when no text model is set up', async () => {
    const { service } = setup(undefined, { models: [] });
    await expect(service.read(user, input({ text: 'Glow Serum' }))).rejects.toThrow(AppError);
  });

  it('reads a TikTok Shop link: listing title and photo go to the model, the photo becomes an upload', async () => {
    const { service, spy, links, storage } = setup(() => ({ ...answer, price: 0, currency: '' }));
    const draft = await service.read(user, input({ text: 'https://vm.tiktok.com/ZGabc123/' }));
    expect(links.read).toHaveBeenCalledWith('https://vm.tiktok.com/ZGabc123/');
    const request = spy.mock.calls[0]![0];
    expect(request.prompt).toContain('Listing title from the shop link:\n"""\nLUMI Glow Serum 30ml – Vitamine C, Cadeautip');
    expect(request.prompt).not.toContain('vm.tiktok.com');
    expect(request.images).toHaveLength(1);
    expect(draft).toMatchObject({ name: 'Glow Serum 30 ml', priceCents: null, source: 'link', shopNotice: 'connect', photos: [{ width: 800, height: 800 }] });
    const photo = draft.photos[0]!;
    expect(photo.uploadKey).toMatch(/^uploads\/user-1\//);
    expect(photo.url).toBe(`signed://${photo.uploadKey}`);
    expect((await storage.getObject(photo.uploadKey)).length).toBeGreaterThan(0);
  });

  it('reads the link field', async () => {
    const { service, links } = setup();
    const draft = await service.read(user, input({ link: 'https://vm.tiktok.com/ZGabc123/', text: '€24,95' }));
    expect(links.read).toHaveBeenCalledWith('https://vm.tiktok.com/ZGabc123/');
    expect(draft.source).toBe('link');
  });

  it('combines a link with pasted price text', async () => {
    const { service, spy } = setup();
    await service.read(user, input({ text: 'https://vm.tiktok.com/ZGabc123/\n€24,95' }));
    expect(spy.mock.calls[0]![0].prompt).toContain('Page text copied by the seller:\n"""\n€24,95');
  });

  it('explains links that aren’t products or that TikTok won’t preview', async () => {
    const video = setup(undefined, { link: { kind: 'not-a-product' } });
    await expect(video.service.read(user, input({ text: 'https://vm.tiktok.com/ZGabc123/' }))).rejects.toThrow(/doesn’t point to a TikTok Shop product/);

    const blocked = setup(undefined, { link: { kind: 'unreadable' } });
    await expect(blocked.service.read(user, input({ text: 'https://vm.tiktok.com/ZGabc123/' }))).rejects.toThrow(/didn’t share the details/);
    expect(blocked.spy).not.toHaveBeenCalled();
    // With other input it carries on without the listing.
    const draft = await blocked.service.read(user, input({ text: 'https://vm.tiktok.com/ZGabc123/ Glow Serum €24,95' }));
    expect(draft.source).toBe('page');
  });

  it('continues without a photo the link didn’t give', async () => {
    const { service, spy } = setup(undefined, { link: product(false) });
    const draft = await service.read(user, input({ text: 'https://vm.tiktok.com/ZGabc123/' }));
    expect(draft.photos).toEqual([]);
    expect(spy.mock.calls[0]![0].images).toEqual([]);
  });

  it('takes the exact standard price and all photos from the seller’s connected shop', async () => {
    const image = (shade: number) => ({ data: solidPng(1000, 1000, [shade, 120, 120]), contentType: 'image/png', width: 1000, height: 1000 });
    const { service, spy, catalog } = setup(() => answer, {
      shop: {
        kind: 'found',
        product: {
          productId: '1729384756102938',
          title: 'LUMI Glow Serum 30ml',
          shopName: 'Lumi Shop',
          description: 'Vitamin C serum with hyaluronic acid.',
          brand: 'LUMI',
          regularPriceCents: 2995,
          images: [image(10), image(80), image(160)],
        },
      },
    });
    const draft = await service.read(user, input({ link: 'https://vm.tiktok.com/ZGabc123/' }));
    expect(catalog.findProduct).toHaveBeenCalledWith(user, '1729384756102938', { maxImages: MAX_PRODUCT_IMAGES });
    // The shop's price wins over whatever the model read (24,95 in the fake answer).
    expect(draft).toMatchObject({ priceCents: 2995, source: 'shop', shopNotice: null });
    expect(draft.tiktokProductId).toMatch(/^\d+$/);
    expect(draft.photos).toHaveLength(3);
    const prompt = spy.mock.calls[0]![0].prompt;
    expect(prompt).toContain("Brand listed in the seller's shop: LUMI");
    expect(prompt).toContain('Vitamin C serum with hyaluronic acid.');
    expect(spy.mock.calls[0]![0].images).toHaveLength(1);
  });

  it('falls back to the link preview when the product isn’t in the connected shop', async () => {
    const { service } = setup(() => ({ ...answer, price: 0, currency: '' }), { shop: { kind: 'not-in-shop' } });
    const draft = await service.read(user, input({ link: 'https://vm.tiktok.com/ZGabc123/' }));
    expect(draft).toMatchObject({ priceCents: null, source: 'link', shopNotice: 'not-in-shop' });
    expect(draft.photos).toHaveLength(1);
  });
});
