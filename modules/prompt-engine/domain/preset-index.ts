import { ValidationError } from '@ellie/core';
import type { ModelProvider } from '@ellie/mod-models/contracts';
import type { PresetCategory, PromptPreset } from '@ellie/mod-prompt-library/contracts';

/** Fast lookup over the in-memory preset list, with per-provider wording overrides applied. */
export class PresetIndex {
  private readonly byId = new Map<string, PromptPreset>();

  constructor(presets: readonly PromptPreset[]) {
    for (const preset of presets) this.byId.set(id(preset.category, preset.key), preset);
  }

  find(category: PresetCategory, key: string): PromptPreset | undefined {
    return this.byId.get(id(category, key));
  }

  get(category: PresetCategory, key: string): PromptPreset {
    const preset = this.find(category, key);
    if (!preset) throw new ValidationError(`Unknown ${category} option '${key}'`);
    return preset;
  }

  list(category: PresetCategory): PromptPreset[] {
    return [...this.byId.values()].filter((p) => p.category === category);
  }
}

export function promptFragment(preset: PromptPreset, provider: ModelProvider): string {
  return preset.modelOverrides[provider]?.promptFragment ?? preset.promptFragment;
}

export function negativeFragment(preset: PromptPreset, provider: ModelProvider): string | null {
  return preset.modelOverrides[provider]?.negativeFragment ?? preset.negativeFragment;
}

const id = (category: string, key: string) => `${category}/${key}`;
