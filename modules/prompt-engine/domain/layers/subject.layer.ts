import type { LayerContext, PromptDraft, PromptLayer } from '../prompt-draft';
import { describePerson } from './person';

/** What the image is of: the product, optionally held by a person. */
export class SubjectLayer implements PromptLayer {
  readonly name = 'subject';

  apply({ input, template, presets, provider }: LayerContext, draft: PromptDraft): void {
    const product = `the ${input.product.brand} ${input.product.name}`;
    if (template.subject === 'product-only') {
      draft.add('subject', this.name, `A commercial product photo for a TikTok Shop listing, showing ${product} as the hero of the image.`);
    } else {
      const person = describePerson(input.avatar ?? null, presets, provider, draft);
      draft.add('subject', this.name, `A social-media photo for a TikTok Shop listing. It shows ${person}, posing with ${product}.`);
    }
    if (input.product.description) {
      draft.add('subject', this.name, `About the product: ${input.product.description}`);
    }
  }
}
