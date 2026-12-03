import { describe, expect, it, vi } from 'vitest';
import { FakeTextAdapter, ProviderError, TextModelRegistry, type TextGenerationRequest, type TextModelAdapter } from '@ellie/ai-providers';
import { AppError } from '@ellie/core';
import type { ModelSource, ModelSpec } from '@ellie/mod-models/contracts';
import { loadSeedModels } from '@ellie/mod-models/server';
import { fakeCarouselPlanAnswer } from '@ellie/mod-prompt-engine/api';
import { CarouselPlannerV1 } from '@ellie/mod-prompt-engine/server';
import { InMemoryStorage } from '@ellie/storage';
import { CarouselPlanningService } from '../api/carousel-planning.service';

const textModel = loadSeedModels().find((m) => m.capabilities.includes('text'))! as ModelSpec;
const product = { id: 'p1', name: 'Matcha Whisk Set', brand: 'Kiyomi Tea', description: null, priceCents: null, brandStyle: null, images: [{ id: 'i1', storageKey: 'p/1.png', contentType: 'image/png' }] };

function service(adapter: TextModelAdapter, models: ModelSpec[] = [textModel]) {
  const storage = new InMemoryStorage();
  void storage.putObject('p/1.png', Buffer.from('png'), { contentType: 'image/png' });
  const modelSource: ModelSource = { get: async () => textModel, list: async () => models };
  return new CarouselPlanningService(
    { getForGeneration: async () => product },
    modelSource,
    new CarouselPlannerV1(),
    new TextModelRegistry([], adapter),
    storage,
    { all: async () => [] },
  );
}

describe('CarouselPlanningService', () => {
  it('sends the product and its photo, and returns a validated plan in the chosen language', async () => {
    const respond = vi.fn((req: TextGenerationRequest) => fakeCarouselPlanAnswer(req));
    const plan = await service(new FakeTextAdapter(respond)).plan('u1', { productId: 'p1', language: 'nl', direction: 'Black Friday' });
    expect(plan.language).toBe('nl');
    expect(plan.conversion.title).toBe('Matcha Whisk Set');
    const request = respond.mock.calls[0]![0];
    expect(request.prompt).toContain('Product: Matcha Whisk Set');
    expect(request.prompt).toContain('Black Friday');
    expect(request.images).toHaveLength(1);
  });

  it('retries once after a temporary failure', async () => {
    let calls = 0;
    const flaky: TextModelAdapter = {
      provider: 'google',
      generateJson: async (req) => {
        if (++calls === 1) throw new ProviderError('google', 'unavailable', 'deadline');
        return { json: fakeCarouselPlanAnswer(req) };
      },
    };
    await expect(service(flaky).plan('u1', { productId: 'p1', language: 'en' })).resolves.toMatchObject({ language: 'en' });
    expect(calls).toBe(2);
  });

  it('answers with a clear error when planning is unavailable', async () => {
    const down: TextModelAdapter = { provider: 'google', generateJson: async () => { throw new ProviderError('google', 'unavailable', 'down'); } };
    await expect(service(down).plan('u1', { productId: 'p1', language: 'en' })).rejects.toBeInstanceOf(AppError);
    await expect(service(new FakeTextAdapter(fakeCarouselPlanAnswer), []).plan('u1', { productId: 'p1', language: 'en' })).rejects.toThrow(/text model/);
  });
});
