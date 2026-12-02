import type { LayerContext, PromptDraft, PromptLayer } from '../prompt-draft';

export const MAX_BRIEF_LENGTH = 1000;

/**
 * The user's own words from the Studio prompt box. They steer the idea, mood and setting, but
 * rank below the product-consistency and safety rules from the other layers.
 */
export class BriefLayer implements PromptLayer {
  readonly name = 'brief';

  apply({ input }: LayerContext, draft: PromptDraft): void {
    const brief = input.brief?.replace(/\s+/g, ' ').trim().slice(0, MAX_BRIEF_LENGTH);
    if (!brief) return;
    draft.add(
      'brief',
      this.name,
      `The client describes the image they want as follows. Follow it for the idea, setting, mood and action, but never change the product itself: "${brief}"`,
    );
  }
}
