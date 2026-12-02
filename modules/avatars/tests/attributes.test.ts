import { describe, expect, it } from 'vitest';
import { ValidationError } from '@ellie/core';
import { AVATAR_GROUPS, AvatarOptionData, MULTI_AVATAR_GROUPS } from '@ellie/mod-prompt-library/contracts';
import { loadSeedPresets } from '@ellie/mod-prompt-library/server';
import { AvatarAttributes } from '../contracts';
import { assertValidAttributes, compactAttributes } from '../domain/attributes';

// The newest version of each avatar preset, enabled ones only (what the library serves).
const avatarPresets = loadSeedPresets().filter((p) => p.category === 'avatars');
const newest = avatarPresets.filter((p) => !avatarPresets.some((o) => o.key === p.key && o.version > p.version) && p.enabled);
const options = newest.map((p) => {
  const data = AvatarOptionData.parse(p.data);
  return { key: p.key, group: data.group, genders: data.genders, gender: data.gender };
});

const valid = { gender: 'gender-female', ageRange: 'age-25-34', skinTone: 'skin-medium', hairStyle: 'hair-bob', hairColor: 'haircolor-black' };

describe('avatar catalogue', () => {
  it('offers only female and male, and options for every group', () => {
    expect(options.filter((o) => o.group === 'gender').map((o) => o.key).sort()).toEqual(['gender-female', 'gender-male']);
    for (const group of AVATAR_GROUPS) expect(options.some((o) => o.group === group), group).toBe(true);
    expect(options.length).toBeGreaterThanOrEqual(140);
  });

  it('keeps facial hair for men', () => {
    for (const o of options.filter((o) => o.group === 'facialHair')) expect(o.genders).toEqual(['male']);
  });
});

describe('avatar attributes', () => {
  it('require the identity groups', () => {
    expect(AvatarAttributes.safeParse(valid).success).toBe(true);
    expect(AvatarAttributes.safeParse({ ...valid, hairStyle: undefined }).success).toBe(false);
  });

  it('take lists (up to 3) only for the multi-choice groups', () => {
    expect(MULTI_AVATAR_GROUPS).toContain('accessories');
    expect(AvatarAttributes.safeParse({ ...valid, accessories: ['acc-glasses', 'acc-watch'] }).success).toBe(true);
    expect(AvatarAttributes.safeParse({ ...valid, accessories: ['acc-glasses', 'acc-watch', 'acc-cap', 'acc-beanie'] }).success).toBe(false);
    expect(AvatarAttributes.safeParse({ ...valid, hairStyle: ['hair-bob'] }).success).toBe(false);
  });

  it('accept only prompt-library presets of the matching group that suit the gender', () => {
    expect(() => assertValidAttributes({ ...valid, features: ['feature-dimples', 'feature-full-lips'] }, options)).not.toThrow();
    expect(() => assertValidAttributes({ ...valid, hairStyle: 'haircolor-black' }, options)).toThrow(ValidationError);
    expect(() => assertValidAttributes({ ...valid, outfit: 'outfit-spacesuit' }, options)).toThrow(/Unknown outfit/);
    expect(() => assertValidAttributes({ ...valid, facialHair: 'beard-full' }, options)).toThrow(/isn't available for this gender/);
    expect(() => assertValidAttributes({ ...valid, gender: 'gender-male', facialHair: 'beard-full' }, options)).not.toThrow();
    expect(() => assertValidAttributes({ ...valid, accessories: ['acc-cap', 'acc-cap'] }, options)).toThrow(/only once/);
  });

  it('drop empty optional groups and empty lists before storing', () => {
    expect(compactAttributes({ ...valid, outfit: undefined, accessories: [] })).toEqual(valid);
  });
});
