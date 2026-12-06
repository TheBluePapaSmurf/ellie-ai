import { SCENE_CATEGORIES, type SceneCategory } from '@ellie/mod-prompt-library/contracts';
import type { ScenePresetKeys, TemplateConfig } from '@ellie/mod-templates/contracts';

/**
 * Resolves which preset each scene category uses.
 * Priority: user override > batch variation (index > 0 only) > template default.
 * Variation is deterministic: the same seed and index always pick the same presets.
 */
export function resolveScene(
  template: TemplateConfig,
  overrides: ScenePresetKeys = {},
  variation?: { index: number; seed: string },
): { scene: ScenePresetKeys; varied: string[] } {
  const scene: ScenePresetKeys = {};
  const varied: string[] = [];

  for (const category of SCENE_CATEGORIES) {
    const override = template.overridable.includes(category) ? overrides[category] : undefined;
    if (override) {
      scene[category] = override;
      continue;
    }
    const pool = template.variation[category];
    if (variation && variation.index > 0 && pool && pool.length > 0) {
      scene[category] = pool[hash(`${variation.seed}:${variation.index}:${category}`) % pool.length];
      varied.push(category);
      continue;
    }
    const fallback = template.defaults[category];
    if (fallback) scene[category] = fallback;
  }
  return { scene, varied };
}

/**
 * Automatic categories: the user may choose them, but neither they nor the template did, so the
 * model picks what suits the product (ArtDirectionLayer says so).
 */
export function autoCategories(template: TemplateConfig, scene: ScenePresetKeys): SceneCategory[] {
  return template.overridable.filter((category) => !scene[category]);
}

/** FNV-1a 32-bit: tiny, fast, stable across runtimes. Not for security. */
export function hash(value: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
