import { describe, expect, it } from 'vitest';
import { ValidationError } from '@ellie/core';
import { AvatarOptionData } from '@ellie/mod-prompt-library/contracts';
import { loadSeedPresets } from '@ellie/mod-prompt-library/server';
import { AvatarAttributes } from '../contracts';
import { assertValidAttributes, compactAttributes } from '../domain/attributes';

const options = loadSeedPresets()
  .filter((p) => p.category === 'avatars')
  .map((p) => ({ key: p.key, group: AvatarOptionData.parse(p.data).group }));

const valid = { gender: 'gender-female', ageRange: 'age-25-34', skinTone: 'skin-medium', hairStyle: 'hair-bob', hairColor: 'haircolor-black' };

describe('avatar attributes', () => {
  it('require the identity groups', () => {
    expect(AvatarAttributes.safeParse(valid).success).toBe(true);
    expect(AvatarAttributes.safeParse({ ...valid, hairStyle: undefined }).success).toBe(false);
  });

  it('accept only prompt-library presets of the matching group', () => {
    expect(() => assertValidAttributes(valid, options)).not.toThrow();
    expect(() => assertValidAttributes({ ...valid, hairStyle: 'haircolor-black' }, options)).toThrow(ValidationError);
    expect(() => assertValidAttributes({ ...valid, outfit: 'outfit-spacesuit' }, options)).toThrow(/Unknown outfit/);
  });

  it('drop empty optional groups before storing', () => {
    expect(compactAttributes({ ...valid, outfit: undefined })).toEqual(valid);
  });
});
