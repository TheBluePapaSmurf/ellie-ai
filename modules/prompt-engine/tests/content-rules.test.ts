import { describe, expect, it } from 'vitest';
import { loadSeedModels } from '@ellie/mod-models/server';
import { loadSeedPresets } from '@ellie/mod-prompt-library/server';
import { findTemplate } from '@ellie/mod-templates/contracts';
import { CarouselPlannerV1, CarouselPlannerV2 } from '../domain/carousel-planner';
import { ChatWriterV1 } from '../domain/chat-writer';
import { CONTENT_RULES_IMAGE, CONTENT_RULES_NEGATIVE, CONTENT_RULES_TEXT } from '../domain/content-rules';
import { HeadlineWriterV1, HeadlineWriterV2 } from '../domain/headline-writer';
import { PostCopywriterV1 } from '../domain/post-copywriter';
import { PromptEngine } from '../domain/prompt-engine';

const product = { name: 'Babyslofjes', brand: 'Lumi', description: 'Zachte slofjes voor baby’s.' };
const presets = loadSeedPresets();
const models = loadSeedModels();
const engine = new PromptEngine();

describe('content rules', () => {
  it('are in every text writer’s instructions', () => {
    const systems = [
      new CarouselPlannerV1().request({ product, language: 'nl' }).system,
      new CarouselPlannerV2().request({ product, language: 'nl' }).system,
      new ChatWriterV1().request({ product, language: 'nl' } as never).system,
      new HeadlineWriterV1().request({ product, language: 'nl' }).system,
      new HeadlineWriterV2().request({ product, language: 'nl' }).system,
      new PostCopywriterV1().request({ language: 'nl', posts: [{ ref: 'e1', templateId: 'product-only', product }] } as never).system,
    ];
    for (const system of systems) expect(system).toContain(CONTENT_RULES_TEXT);
  });

  it.each(['product-only', 'person-with-product'])('are in every image prompt (%s), for every provider', (templateId) => {
    for (const model of models.filter((m) => m.capabilities.includes('image'))) {
      const spec = engine.build(
        {
          template: findTemplate(templateId)!,
          model,
          product: { ...product, priceCents: null, brandStyle: null, referenceImageIds: ['p1'] },
          avatar: null,
          aspectRatio: model.aspectRatios[0]!,
          quality: model.qualityOptions[0]!.key,
          text: { mode: 'none' },
        },
        presets,
      );
      expect(spec.positive).toContain(CONTENT_RULES_IMAGE);
      for (const term of CONTENT_RULES_NEGATIVE.split(', ')) expect(spec.negative).toContain(term);
    }
  });

  it('stay in an adjusted image', () => {
    const flare = models.find((m) => m.key === 'openai-gpt-image-2-5-flare')!;
    const source = engine.build(
      { template: findTemplate('product-only')!, model: flare, product: { ...product, priceCents: null, brandStyle: null, referenceImageIds: ['p1'] }, avatar: null, aspectRatio: '9:16', quality: 'standard', text: { mode: 'none' } },
      presets,
    );
    const spec = engine.revise(source, { mode: 'adjust', instruction: 'make it brighter', sourceImageId: 'a1' }, flare);
    expect(spec.positive).toContain(CONTENT_RULES_IMAGE);
  });
});
