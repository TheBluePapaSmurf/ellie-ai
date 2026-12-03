import type { LayerContext, PromptDraft, PromptLayer } from '../prompt-draft';
import { addPersonAppeal } from './appeal';
import { describePerson } from './person';

/** What the image is of: the product, optionally held by a person — or, for avatars, the person alone. */
export class SubjectLayer implements PromptLayer {
  readonly name = 'subject';

  apply({ input, template, presets, provider }: LayerContext, draft: PromptDraft): void {
    if (template.subject === 'avatar-portrait') {
      const person = describePerson(input.avatar ?? null, presets, provider, draft);
      draft.add(
        'subject',
        this.name,
        `A professional identity portrait of ${person}, from mid-chest up, facing the camera with a natural, relaxed expression, photographed like a high-end beauty or fashion headshot with soft, flattering light. ` +
          'This image is the reference for this exact person in future photos: show the face clearly and sharply, both eyes visible, hair away from the face, on a plain light-grey seamless background.',
      );
      addPersonAppeal(draft, this.name);
      return;
    }
    if (!input.product || template.subject === 'carousel-slide') return; // carousel slides: CarouselSlideLayer
    const product = `the ${input.product.brand} ${input.product.name}`;
    if (template.subject === 'product-only') {
      draft.add('subject', this.name, `A commercial product photo for a TikTok Shop listing, showing ${product} as the hero of the image.`);
    } else {
      const person = describePerson(input.avatar ?? null, presets, provider, draft);
      draft.add('subject', this.name, `A social-media photo for a TikTok Shop listing. It shows ${person}, posing with ${product}.`);
      addPersonAppeal(draft, this.name);
    }
    if (input.product.description) {
      draft.add('subject', this.name, `About the product: ${input.product.description}`);
    }
  }
}
