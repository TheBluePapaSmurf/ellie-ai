import { describe, expect, it } from 'vitest';
import { loadSeedPresets } from '@ellie/mod-prompt-library/server';
import { describePerson } from '../domain/layers/person';
import { PresetIndex } from '../domain/preset-index';
import { PromptDraft } from '../domain/prompt-draft';

const presets = new PresetIndex(loadSeedPresets());

describe('describePerson', () => {
  it('describes every chosen option in a natural order, including multi-choice groups', () => {
    const draft = new PromptDraft('openai');
    const text = describePerson(
      {
        name: 'Max',
        attributes: {
          gender: 'gender-male',
          ageRange: 'age-25-34',
          hairColor: 'haircolor-chestnut',
          hairStyle: 'hair-quiff',
          facialHair: 'beard-stubble',
          eyeColor: 'eyecolor-green',
          accessories: ['acc-glasses', 'acc-watch'],
        },
        referenceImageId: null,
      },
      presets,
      'openai',
      draft,
    );
    expect(text).toBe(
      'a man in their late twenties to early thirties, with green eyes, with light stubble, with a quiff hairstyle, chestnut brown hair colour, wearing glasses, wearing a wristwatch',
    );
    expect(draft.presetVersions['avatars/acc-watch']).toBe(1);
  });
});
