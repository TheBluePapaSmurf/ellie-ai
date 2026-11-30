import { describe, expect, it } from 'vitest';
import { AvatarOptionData, PresetCategory, SafeAreaData, TypographyData } from '../contracts';
import { loadSeedPresets } from '../server/seed-data';

const presets = loadSeedPresets();

describe('prompt library seed', () => {
  it('has unique category/key/version triples and covers every category', () => {
    const ids = presets.map((p) => `${p.category}/${p.key}@${p.version}`);
    expect(new Set(ids).size).toBe(ids.length);
    for (const category of PresetCategory.options) {
      expect(presets.some((p) => p.category === category), category).toBe(true);
    }
  });

  it('gives structured presets valid data', () => {
    for (const p of presets.filter((p) => p.category === 'safe-areas')) SafeAreaData.parse(p.data);
    for (const p of presets.filter((p) => p.category === 'typography')) TypographyData.parse(p.data);
    for (const p of presets.filter((p) => p.category === 'avatars')) AvatarOptionData.parse(p.data);
  });

  it('gives negative-prompt presets a negative fragment and scene presets a prompt fragment', () => {
    for (const p of presets) {
      if (p.category === 'negative-prompts') expect(p.negativeFragment, p.key).toBeTruthy();
      else expect(p.promptFragment.trim(), `${p.category}/${p.key}`).not.toBe('');
    }
  });
});

describe('browser DTO', () => {
  it('never exposes prompt text', async () => {
    const { toPresetDto } = await import('../contracts');
    for (const preset of presets) {
      const dto = toPresetDto(preset) as unknown as Record<string, unknown>;
      expect(dto).not.toHaveProperty('promptFragment');
      expect(dto).not.toHaveProperty('negativeFragment');
      expect(dto).not.toHaveProperty('modelOverrides');
    }
  });
});
