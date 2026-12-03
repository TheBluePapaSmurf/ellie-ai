import { describe, expect, it } from 'vitest';
import { CreateSelfAvatarInput, MAX_SELF_PHOTOS, MIN_SELF_PHOTOS } from '../contracts';

const photos = (n: number) => Array.from({ length: n }, (_, i) => ({ uploadKey: `uploads/u/${i}` }));
const valid = {
  name: 'Sanne',
  attributes: { gender: 'gender-female', ageRange: 'age-35-44' },
  photos: photos(8),
  consent: true,
  modelKey: 'google-gemini-3-1-flash-image',
  quality: 'standard',
};

describe('CreateSelfAvatarInput', () => {
  it('accepts a complete request', () => {
    expect(CreateSelfAvatarInput.safeParse(valid).success).toBe(true);
  });

  it('requires the explicit "this is me" confirmation', () => {
    expect(CreateSelfAvatarInput.safeParse({ ...valid, consent: false }).success).toBe(false);
    const { consent: _, ...without } = valid;
    expect(CreateSelfAvatarInput.safeParse(without).success).toBe(false);
  });

  it(`takes ${MIN_SELF_PHOTOS}–${MAX_SELF_PHOTOS} photos`, () => {
    expect(CreateSelfAvatarInput.safeParse({ ...valid, photos: photos(MIN_SELF_PHOTOS - 1) }).success).toBe(false);
    expect(CreateSelfAvatarInput.safeParse({ ...valid, photos: photos(MIN_SELF_PHOTOS) }).success).toBe(true);
    expect(CreateSelfAvatarInput.safeParse({ ...valid, photos: photos(MAX_SELF_PHOTOS) }).success).toBe(true);
    expect(CreateSelfAvatarInput.safeParse({ ...valid, photos: photos(MAX_SELF_PHOTOS + 1) }).success).toBe(false);
  });

  it('describes the person with gender and age only (the photos show the rest)', () => {
    expect(CreateSelfAvatarInput.safeParse({ ...valid, attributes: { gender: 'gender-female' } }).success).toBe(false);
    expect(CreateSelfAvatarInput.safeParse({ ...valid, attributes: { ...valid.attributes, hairColor: 'haircolor-blond' } }).success).toBe(false);
  });
});
