import { describe, expect, it } from 'vitest';
import type { ModelSpec } from '@ellie/mod-models/contracts';
import { loadSeedModels } from '@ellie/mod-models/server';
import { loadSeedPresets } from '@ellie/mod-prompt-library/server';
import { findTemplate } from '@ellie/mod-templates/contracts';
import type { PromptInput } from '../contracts';
import { PERSON_APPEAL, SELF_FLATTERING } from '../domain/layers/appeal';
import { PromptEngine } from '../domain/prompt-engine';

const presets = loadSeedPresets();
const models = loadSeedModels();
const model = (key: string): ModelSpec => models.find((m) => m.key === key)!;
const GOOGLE = model('google-gemini-3-1-flash-image');
const OPENAI = model('openai-gpt-image-2');
const engine = new PromptEngine();
const portrait = findTemplate('avatar-portrait')!;
const person = findTemplate('person-with-product')!;

const photos = Array.from({ length: 12 }, (_, i) => `photo-${i}`);
const self = {
  kind: 'self' as const,
  name: 'Sanne',
  attributes: { gender: 'gender-female', ageRange: 'age-35-44' },
  notes: 'always wears round glasses',
  identityPhotoIds: photos,
  referenceImageId: null as string | null,
};

const input = (overrides: Partial<PromptInput>): PromptInput => ({
  template: portrait,
  model: GOOGLE,
  product: null,
  avatar: self,
  aspectRatio: '3:4',
  quality: 'standard',
  text: { mode: 'none' },
  ...overrides,
});

describe('self avatars in prompts', () => {
  it('builds the portrait from the user’s own photos, flattering but unchanged', () => {
    const spec = engine.build(input({}), presets);
    const identity = spec.references.filter((r) => r.role === 'AVATAR_IDENTITY_REFERENCE');
    expect(identity.length).toBe(Math.min(photos.length, GOOGLE.maxReferenceImages));
    expect(identity[0]!.imageId).toBe('photo-0'); // the main photo comes first
    expect(spec.positive).toContain(SELF_FLATTERING);
    expect(spec.positive).not.toContain(PERSON_APPEAL);
    expect(spec.positive).toContain('round glasses');
    expect(spec.positive).not.toContain('Sanne'); // the name never goes into the image prompt
    expect(spec.negative).toContain('different person');
    expect(spec).toMatchSnapshot();
  });

  it('refuses models that cannot keep a face from photos', () => {
    expect(OPENAI.referenceRoles).not.toContain('AVATAR_IDENTITY_REFERENCE');
    expect(() => engine.build(input({ model: OPENAI }), presets)).toThrow(/keep your face/);
    expect(() => engine.build(input({ avatar: { ...self, identityPhotoIds: [] } }), presets)).toThrow(/photos/i);
  });

  it('uses the portrait plus a few own photos in later images, leaving room for the product', () => {
    const spec = engine.build(
      input({
        template: person,
        aspectRatio: '9:16',
        avatar: { ...self, referenceImageId: 'portrait' },
        product: { name: 'Serum', brand: 'Lumi', description: null, referenceImageIds: ['p1', 'p2', 'p3', 'p4'] },
      }),
      presets,
    );
    const identity = spec.references.filter((r) => r.role === 'AVATAR_IDENTITY_REFERENCE').map((r) => r.imageId);
    expect(identity).toEqual(['portrait', 'photo-0', 'photo-1']);
    expect(spec.references.some((r) => r.role === 'PRODUCT_REFERENCE')).toBe(true);
    expect(spec.references.length).toBeLessThanOrEqual(GOOGLE.maxReferenceImages);
    expect(spec.positive).toContain(SELF_FLATTERING);
    expect(spec.positive).not.toContain(PERSON_APPEAL);
  });
});
