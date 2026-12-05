/** Reading a shop page (pasted text / screenshots) with a fake text model; no database needed. */
import { describe, expect, it, vi } from 'vitest';
import { FakeTextAdapter, TextModelRegistry, solidPng, type TextGenerationRequest } from '@ellie/ai-providers';
import { AppError, ValidationError } from '@ellie/core';
import type { ModelSource, ModelSpec } from '@ellie/mod-models/contracts';
import { loadSeedModels } from '@ellie/mod-models/server';
import { ProductDetailsReaderV1 } from '@ellie/mod-prompt-engine/server';
import { createLogger } from '@ellie/observability';
import { InMemoryStorage } from '@ellie/storage';
import { ProductDetailsService } from '../api/product-details.service';
import { ReadProductDetailsInput, onlyLinks } from '../contracts';

const textModel = loadSeedModels().find((m) => m.capabilities.includes('text'))! as ModelSpec;
const user = 'user-1';
const answer = { name: 'Glow Serum 30 ml', brand: 'Lumi Skin', description: 'A light vitamin C serum.', price: 24.95, currency: 'EUR' };

function setup(respond: (request: TextGenerationRequest) => unknown = () => answer, models: ModelSpec[] = [textModel]) {
  const storage = new InMemoryStorage();
  const spy = vi.fn(respond);
  const service = new ProductDetailsService(
    storage,
    { get: async () => models[0] ?? null, list: async () => models } as unknown as ModelSource,
    new TextModelRegistry([], new FakeTextAdapter(spy)),
    new ProductDetailsReaderV1(),
    createLogger({ service: 'test', level: 'silent' }),
  );
  return { storage, spy, service };
}

const input = (value: unknown) => ReadProductDetailsInput.parse(value);

describe('ReadProductDetailsInput', () => {
  it('needs text or a screenshot', () => {
    expect(ReadProductDetailsInput.safeParse({ text: '  ' }).success).toBe(false);
    expect(ReadProductDetailsInput.safeParse({ screenshots: ['uploads/u/1'] }).success).toBe(true);
  });

  it('explains that a link alone can’t be read', () => {
    const result = ReadProductDetailsInput.safeParse({ text: 'https://vt.tiktok.com/ZSabc123/' });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toMatch(/link alone/);
    expect(onlyLinks('https://shop.tiktok.com/x www.example.com')).toBe(true);
    expect(onlyLinks('Glow Serum https://shop.tiktok.com/x')).toBe(false);
    expect(onlyLinks('')).toBe(false);
  });
});

describe('ProductDetailsService', () => {
  it('reads pasted text into form fields', async () => {
    const { service, spy } = setup();
    const draft = await service.read(user, input({ text: 'Lumi Skin Glow Serum 30 ml €24,95' }));
    expect(draft).toEqual({ name: 'Glow Serum 30 ml', brand: 'Lumi Skin', description: 'A light vitamin C serum.', priceCents: 2495 });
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
    const { service } = setup(undefined, []);
    await expect(service.read(user, input({ text: 'Glow Serum' }))).rejects.toThrow(AppError);
  });
});
