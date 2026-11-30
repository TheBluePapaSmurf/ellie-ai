import type { LayerContext, PromptDraft, PromptLayer } from '../prompt-draft';

/** Marks batch images as deliberately different; the preset choices were varied in resolveScene. */
export class VariationLayer implements PromptLayer {
  readonly name = 'variation';

  apply({ input, varied }: LayerContext, draft: PromptDraft): void {
    if (!input.variation || input.variation.index === 0 || varied.length === 0) return;
    draft.add(
      'variation',
      this.name,
      'This image is one of a set: make it a distinct shot from the others, while keeping the product identical.',
    );
  }
}

/** Template-level negatives (general + per subject mode). */
export class NegativePromptLayer implements PromptLayer {
  readonly name = 'negative';

  apply({ template, presets }: LayerContext, draft: PromptDraft): void {
    for (const key of template.negativePresets) draft.useNegativePreset(presets.get('negative-prompts', key));
    if (!draft.trace.includes(this.name)) draft.trace.push(this.name);
  }
}
