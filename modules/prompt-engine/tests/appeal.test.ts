import { describe, expect, it } from 'vitest';
import type { ModelSpec } from '@ellie/mod-models/contracts';
import { loadSeedModels } from '@ellie/mod-models/server';
import { loadSeedPresets } from '@ellie/mod-prompt-library/server';
import { findTemplate } from '@ellie/mod-templates/contracts';
import type { PromptInput } from '../contracts';
import { sampleCarouselPlan } from '../domain/carousel-planner';
import { PERSON_APPEAL } from '../domain/layers/appeal';
import { PromptEngine } from '../domain/prompt-engine';

const presets = loadSeedPresets();
const model = loadSeedModels().find((m) => m.key === 'openai-gpt-image-2')! as ModelSpec;
const engine = new PromptEngine();
const product = { name: 'Glow Serum', brand: 'Lumi', description: null, referenceImageIds: ['img'] };
const avatar = { name: 'Mia', attributes: { gender: 'gender-female', ageRange: 'age-60-plus', bodyType: 'body-plus-size' }, referenceImageId: null };
const build = (input: Partial<PromptInput>) =>
  engine.build({ template: findTemplate('product-only')!, model, product, aspectRatio: '9:16', quality: 'standard', text: { mode: 'none' }, ...input }, presets);

describe('attractive, photogenic people', () => {
  it('applies to portraits, person-with-product and carousel slides, once each', () => {
    const specs = [
      build({ template: findTemplate('avatar-portrait')!, product: null, avatar, aspectRatio: '3:4' }),
      build({ template: findTemplate('person-with-product')!, avatar }),
      build({ template: findTemplate('product-carousel')!, aspectRatio: '3:4', slide: { role: 'problem', plan: sampleCarouselPlan({ product, language: 'nl' }) } }),
    ];
    for (const spec of specs) {
      expect(spec.positive.split(PERSON_APPEAL).length - 1).toBe(1);
      expect(spec.negative).toContain('unflattering angle');
    }
  });

  it('keeps the chosen traits (age, body type) and leaves product-only images alone', () => {
    const portrait = build({ template: findTemplate('avatar-portrait')!, product: null, avatar, aspectRatio: '3:4' });
    expect(portrait.positive).toMatch(/sixties/);
    expect(portrait.positive).toMatch(/plus size/);
    expect(build({}).positive).not.toContain(PERSON_APPEAL);
  });
});
