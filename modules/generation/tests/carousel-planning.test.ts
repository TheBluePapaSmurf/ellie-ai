import { describe, expect, it, vi } from 'vitest';
import { FakeTextAdapter, ProviderError, TextModelRegistry, type TextGenerationRequest, type TextModelAdapter } from '@ellie/ai-providers';
import { AppError } from '@ellie/core';
import type { ModelSource, ModelSpec } from '@ellie/mod-models/contracts';
import { loadSeedModels } from '@ellie/mod-models/server';
import { fakeCarouselPlanAnswer } from '@ellie/mod-prompt-engine/api';
import type { CarouselPlanner } from '@ellie/mod-prompt-engine/contracts';
import { CarouselPlannerV1, CarouselPlannerV2, sampleCarouselPlan } from '@ellie/mod-prompt-engine/server';
import { InMemoryStorage } from '@ellie/storage';
import { CarouselPlanningService } from '../api/carousel-planning.service';

const textModel = loadSeedModels().find((m) => m.capabilities.includes('text'))! as ModelSpec;
const product = { id: 'p1', name: 'Matcha Whisk Set', brand: 'Kiyomi Tea', description: null, priceCents: null, brandStyle: null, offer: null, look: null, images: [{ id: 'i1', storageKey: 'p/1.png', contentType: 'image/png' }] };

function service(adapter: TextModelAdapter, models: ModelSpec[] = [textModel], planner: CarouselPlanner = new CarouselPlannerV1()) {
  const storage = new InMemoryStorage();
  void storage.putObject('p/1.png', Buffer.from('png'), { contentType: 'image/png' });
  const modelSource: ModelSource = { get: async () => textModel, list: async () => models };
  return new CarouselPlanningService(
    { getForGeneration: async () => product },
    modelSource,
    planner,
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
      provider: 'openai',
      generateJson: async (req) => {
        if (++calls === 1) throw new ProviderError('openai', 'unavailable', 'deadline');
        return { json: fakeCarouselPlanAnswer(req) };
      },
    };
    await expect(service(flaky).plan('u1', { productId: 'p1', language: 'en' })).resolves.toMatchObject({ language: 'en' });
    expect(calls).toBe(2);
  });

  it('answers with a clear error when planning is unavailable', async () => {
    const down: TextModelAdapter = { provider: 'openai', generateJson: async () => { throw new ProviderError('openai', 'unavailable', 'down'); } };
    await expect(service(down).plan('u1', { productId: 'p1', language: 'en' })).rejects.toBeInstanceOf(AppError);
    await expect(service(new FakeTextAdapter(fakeCarouselPlanAnswer), []).plan('u1', { productId: 'p1', language: 'en' })).rejects.toThrow(/text model/);
  });
});

describe('CarouselPlanningService copy review', () => {
  /** A sample plan with a real hook and no empty praise: passes the V2 review. */
  const clean = () => {
    const { language: _language, ...plan } = sampleCarouselPlan({ product: { name: 'Matcha Whisk Set', brand: 'Kiyomi Tea', description: null }, language: 'en' });
    plan.problem.headline = 'Lumpy matcha again?';
    plan.conversion.benefits = [
      { label: 'Bamboo whisk', icon: 'leaf' },
      { label: 'Smooth foam', icon: 'sparkle' },
      { label: 'Ceramic bowl', icon: 'heart' },
    ];
    return plan;
  };

  it('asks for one rewrite with the review notes when the first plan has copy problems', async () => {
    const answers = [fakeCarouselPlanAnswer({ prompt: 'Product: Matcha Whisk Set' }), clean()];
    const respond = vi.fn((_req: TextGenerationRequest) => answers.shift());
    const plan = await service(new FakeTextAdapter(respond), [textModel], new CarouselPlannerV2()).plan('u1', { productId: 'p1', language: 'en' });
    expect(respond).toHaveBeenCalledTimes(2);
    expect(respond.mock.calls[1]![0].prompt).toContain('is a label, not a hook');
    expect(plan.problem.headline).toBe('Lumpy matcha again?');
  });

  it('makes one call when the first plan is clean', async () => {
    const respond = vi.fn((_req: TextGenerationRequest) => clean());
    await service(new FakeTextAdapter(respond), [textModel], new CarouselPlannerV2()).plan('u1', { productId: 'p1', language: 'en' });
    expect(respond).toHaveBeenCalledTimes(1);
  });

  it('keeps the first plan when the rewrite fails', async () => {
    let calls = 0;
    const adapter: TextModelAdapter = {
      provider: 'openai',
      generateJson: async (req) => {
        if (++calls === 2) throw new ProviderError('openai', 'unavailable', 'deadline');
        return { json: fakeCarouselPlanAnswer(req) };
      },
    };
    const plan = await service(adapter, [textModel], new CarouselPlannerV2()).plan('u1', { productId: 'p1', language: 'en' });
    expect(calls).toBe(2);
    expect(plan.problem.headline).toBe('The problem:');
  });
});
