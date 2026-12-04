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

/**
 * "Automatic" scene choices: instead of a fixed default (eye-level, 50 mm, centred, studio…), the
 * model is asked to choose what suits THIS product and its buyer, like an art director would.
 * Only categories left open by both the user and the template are mentioned.
 */
export class ArtDirectionLayer implements PromptLayer {
  readonly name = 'art-direction';

  apply({ auto, template }: LayerContext, draft: PromptDraft): void {
    if (auto.length === 0) return;
    const open = new Set(auto);
    const person = template.subject === 'person-with-product';

    const shot: string[] = [];
    if (open.has('camera')) shot.push('camera angle and distance');
    if (open.has('lenses')) shot.push('lens');
    if (open.has('composition')) shot.push('framing');
    if (shot.length > 0) {
      draft.add(
        'composition',
        this.name,
        `Choose the ${list(shot)} that show this product most appealingly for what it is and how it is used — ` +
          'for example close and detailed for small items or textures, or wider when the setting tells the story. ' +
          'Avoid a default straight-on, dead-centre catalogue shot unless it truly suits the product.',
      );
    }

    if (open.has('environments')) {
      draft.add(
        'scene',
        this.name,
        `Choose a real, specific setting where this product's buyers naturally ${person ? 'use it' : 'keep or use it'} ` +
          '(for example a bathroom shelf for skincare, a gym or park for sportswear, a kitchen counter for food), with a few believable everyday details. Not a studio or plain backdrop.',
      );
    }
    if (open.has('lighting')) {
      draft.add('scene', this.name, 'Choose natural, believable light that fits that setting and moment (daylight, window light, golden hour or warm indoor light), flattering the product.');
    }
  }
}

function list(items: string[]): string {
  return items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}
