import type { SceneCategory } from '@ellie/mod-prompt-library/contracts';
import type { LayerContext, PromptDraft, PromptLayer, SectionKind } from '../prompt-draft';

function usePresets(
  context: LayerContext,
  draft: PromptDraft,
  layer: string,
  kind: SectionKind,
  categories: SceneCategory[],
): void {
  for (const category of categories) {
    const key = context.scene[category];
    if (key) draft.usePreset(kind, layer, context.presets.get(category, key));
  }
}

/** Camera position, lens and framing. */
export class CompositionLayer implements PromptLayer {
  readonly name = 'composition';
  apply(context: LayerContext, draft: PromptDraft): void {
    usePresets(context, draft, this.name, 'composition', ['camera', 'lenses', 'composition']);
  }
}

/** Where it happens and how it looks: environment, light, visual style. */
export class SceneLayer implements PromptLayer {
  readonly name = 'scene';
  apply(context: LayerContext, draft: PromptDraft): void {
    usePresets(context, draft, this.name, 'scene', ['environments', 'lighting', 'styles']);
  }
}
