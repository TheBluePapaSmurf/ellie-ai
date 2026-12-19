import type { LayerContext, PromptDraft, PromptLayer } from '../prompt-draft';
import { CONTENT_RULES_IMAGE, CONTENT_RULES_NEGATIVE } from '../content-rules';
import { hash } from '../scene';

/** Directions for later images of a set when the scene is automatic (where the model picks the rest). */
const SHOT_IDEAS = [
  'come in close so the details and texture fill the frame',
  'step back and show more of the setting around it',
  'shoot from a higher angle, looking down',
  'shoot from a lower angle, at the product’s level',
  'pick a different spot or room where it is used',
  'catch the moment of use, slightly candid',
] as const;

/** Marks batch images as deliberately different; the preset choices were varied in resolveScene. */
export class VariationLayer implements PromptLayer {
  readonly name = 'variation';

  apply({ input, varied, auto }: LayerContext, draft: PromptDraft): void {
    const variation = input.variation;
    if (!variation || variation.index === 0 || (varied.length === 0 && auto.length === 0)) return;
    if (input.custom) return; // a user's own template: their prompt decides, Ellie adds no shot ideas
    draft.add(
      'variation',
      this.name,
      'This image is one of a set: make it a distinct shot from the others, while keeping the product identical.',
    );
    // Automatic scenes have no preset pool to vary: steer each image of the set to another idea.
    if (auto.length > 0) {
      const idea = SHOT_IDEAS[hash(`${variation.seed}:${variation.index}:auto`) % SHOT_IDEAS.length];
      draft.add('variation', this.name, `For this one, ${idea}.`);
    }
  }
}

/** Content rules (content-rules.ts): adults only, nothing suggestive. In every image prompt, last. */
export class ContentRulesLayer implements PromptLayer {
  readonly name = 'content-rules';

  apply(_context: LayerContext, draft: PromptDraft): void {
    draft.add('rules', this.name, CONTENT_RULES_IMAGE);
    draft.addNegative(CONTENT_RULES_NEGATIVE);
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
