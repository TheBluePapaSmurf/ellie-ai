import { describe, expect, it } from 'vitest';
import { loadSeedPresets } from '@ellie/mod-prompt-library/server';
import { TEMPLATES, TemplateConfig } from '../contracts';

const presets = loadSeedPresets();
const has = (category: string, key: string) => presets.some((p) => p.category === category && p.key === key);

describe('templates', () => {
  it('are valid, uniquely identified configs', () => {
    for (const template of TEMPLATES) TemplateConfig.parse(template);
    expect(new Set(TEMPLATES.map((t) => t.id)).size).toBe(TEMPLATES.length);
  });

  it('only refer to presets that exist in the prompt library', () => {
    for (const template of TEMPLATES) {
      for (const [category, key] of Object.entries(template.defaults)) {
        expect(has(category, key!), `${template.id} default ${category}/${key}`).toBe(true);
      }
      for (const [category, keys] of Object.entries(template.variation)) {
        for (const key of keys!) expect(has(category, key), `${template.id} variation ${category}/${key}`).toBe(true);
      }
      for (const key of template.negativePresets) {
        expect(has('negative-prompts', key), `${template.id} negative ${key}`).toBe(true);
      }
    }
  });

  it('have a safe area for their recommended aspect ratio', () => {
    for (const template of TEMPLATES) {
      const found = presets.some(
        (p) => p.category === 'safe-areas' && (p.data as { aspectRatio?: string }).aspectRatio === template.recommendedAspectRatio,
      );
      expect(found, template.id).toBe(true);
    }
  });
});
