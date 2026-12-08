import type { ModelProvider, ModelSpec } from '@ellie/mod-models/contracts';
import type { PromptPreset, SceneCategory } from '@ellie/mod-prompt-library/contracts';
import type { ScenePresetKeys, TemplateConfig } from '@ellie/mod-templates/contracts';
import type { OverlayText, PromptInput, PromptReference } from '../contracts';
import { negativeFragment, promptFragment, type PresetIndex } from './preset-index';

/** Where a section belongs in the final prompt; formatters order by this, not by layer order. */
export type SectionKind = 'subject' | 'references' | 'consistency' | 'composition' | 'scene' | 'brief' | 'safe-area' | 'text' | 'variation' | 'rules';

export interface PromptSection {
  kind: SectionKind;
  layer: string;
  text: string;
}

/** Resolved, read-only context shared by all layers. */
export interface LayerContext {
  input: PromptInput;
  template: TemplateConfig;
  model: ModelSpec;
  provider: ModelProvider;
  presets: PresetIndex;
  scene: ScenePresetKeys;
  /** Categories whose preset came from batch variation (not default, not user choice). */
  varied: string[];
  /** Categories left to the model (automatic: no user choice, no template default). */
  auto: SceneCategory[];
  /** The exact on-image texts (headline, price, old price, deal, CTA), offers already resolved. */
  texts: OverlayText;
}

/**
 * Mutable accumulator the layers write into. Layers never format the final string; that is the
 * model formatter's job, so provider-specific phrasing lives in exactly one place.
 */
export class PromptDraft {
  readonly sections: PromptSection[] = [];
  readonly negatives: string[] = [];
  readonly references: PromptReference[] = [];
  readonly presetVersions: Record<string, number> = {};
  readonly trace: string[] = [];

  constructor(private readonly provider: ModelProvider) {}

  add(kind: SectionKind, layer: string, text: string | null | undefined): void {
    const trimmed = text?.trim();
    if (!trimmed) return;
    this.sections.push({ kind, layer, text: trimmed });
    if (!this.trace.includes(layer)) this.trace.push(layer);
  }

  /** Adds a preset's positive fragment and remembers its version (and its negative, if any). */
  usePreset(kind: SectionKind, layer: string, preset: PromptPreset): void {
    this.presetVersions[`${preset.category}/${preset.key}`] = preset.version;
    this.add(kind, layer, promptFragment(preset, this.provider));
    this.addNegative(negativeFragment(preset, this.provider));
  }

  /** Records a preset that only contributes negatives. */
  useNegativePreset(preset: PromptPreset): void {
    this.presetVersions[`${preset.category}/${preset.key}`] = preset.version;
    this.addNegative(negativeFragment(preset, this.provider));
  }

  addNegative(fragment: string | null | undefined): void {
    for (const part of (fragment ?? '').split(',')) {
      const term = part.trim();
      if (term && !this.negatives.includes(term)) this.negatives.push(term);
    }
  }

  addReference(reference: PromptReference): void {
    if (!this.references.some((r) => r.imageId === reference.imageId)) this.references.push(reference);
  }

  sectionsOf(kind: SectionKind): string[] {
    return this.sections.filter((s) => s.kind === kind).map((s) => s.text);
  }
}

export interface PromptLayer {
  readonly name: string;
  apply(context: LayerContext, draft: PromptDraft): void;
}
