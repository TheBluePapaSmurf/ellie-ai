import type { AvatarSnapshot } from '../../contracts';
import type { LayerContext, PromptDraft, PromptLayer } from '../prompt-draft';
import { describePerson } from './person';

/** `{product}`, `{ Brand }`…: letters only, case and spaces ignored. */
const PLACEHOLDER = /\{\s*([a-z]+)\s*\}/gi;

/** Placeholders the layer fills; anything else in braces stays as the user wrote it. */
const KNOWN = new Set(['product', 'name', 'brand', 'description', 'person']);

/** Which known placeholders a prompt uses (lower-case). */
export function placeholdersIn(prompt: string): Set<string> {
  const used = new Set<string>();
  for (const match of prompt.matchAll(PLACEHOLDER)) {
    const key = match[1]!.toLowerCase();
    if (KNOWN.has(key)) used.add(key);
  }
  return used;
}

/**
 * The stand-in for "the person on slide 1" that later slides of a carousel get (no attributes, no
 * kind): its identity reference keeps the face, so there is nothing to describe.
 */
function isSlideOnePerson(avatar: AvatarSnapshot): boolean {
  return !avatar.kind && !avatar.notes && Object.keys(avatar.attributes).length === 0;
}

/**
 * A user's own template: their master prompt IS the description of the image (instead of Ellie's
 * SubjectLayer). To make one prompt work with every product, placeholders are filled per product
 * (`{product}`, `{name}`, `{brand}`, `{description}`) and avatar (`{person}`); only what the prompt
 * doesn't place itself is added, in one short neutral line, so the product is always named.
 *
 * The template is leading: Ellie adds no style, camera, light, pose or appeal of her own. What
 * still applies: product fidelity (ProductConsistencyLayer), the presets the user linked or chose,
 * the Studio brief, the chosen texts, the safe area (unless switched off) and the content rules.
 * Carousel templates pass one slide at a time: the shared prompt, then that slide's own prompt.
 */
export class CustomTemplateLayer implements PromptLayer {
  readonly name = 'custom-template';

  apply({ input, presets, provider }: LayerContext, draft: PromptDraft): void {
    const custom = input.custom;
    if (!custom || !input.product) return;

    const { product } = input;
    const productWords = `the ${[product.brand, product.name].map((part) => part.trim()).filter(Boolean).join(' ')}`;
    const description = product.description?.trim() ?? '';
    const slide = custom.slide;
    const text = [custom.positive, slide?.prompt ?? ''].join('\n');
    const used = placeholdersIn(text);
    const avatar = input.avatar && !isSlideOnePerson(input.avatar) ? input.avatar : null;
    // A person is only described when the prompt asks for one or an avatar was chosen.
    const person = used.has('person') || avatar ? describePerson(avatar, presets, provider, draft) : null;
    const values: Record<string, string> = {
      product: productWords,
      name: product.name.trim(),
      brand: product.brand.trim(),
      description,
      person: person ?? '',
    };
    const fill = (prompt: string) => prompt.replace(PLACEHOLDER, (whole, key: string) => values[key.toLowerCase()] ?? whole).trim();

    const shared = fill(custom.positive);
    if (shared) draft.add('subject', this.name, shared);
    if (custom.promptOnly) {
      // Daily Drops: the user's words only (placeholders filled), no lines of Ellie's.
      if (slide) draft.add('subject', this.name, fill(slide.prompt));
      draft.addNegative(custom.negative.replace(/[\r\n;]+/g, ','));
      return;
    }
    if (slide) draft.add('subject', this.name, `Slide ${slide.index + 1} of ${slide.count} of a carousel: ${fill(slide.prompt)}`);

    if (!used.has('product') && !used.has('name')) {
      draft.add(
        'subject',
        this.name,
        slide ? `The product of this carousel is ${productWords}; show it where this slide asks for it.` : `The product in this image is ${productWords}.`,
      );
    }
    if (description && !used.has('description')) draft.add('subject', this.name, `About the product: ${description}`);
    if (avatar && !used.has('person')) draft.add('subject', this.name, `The person in the image is ${person}.`);

    // Negatives are a comma list; a user may also have put each on its own line.
    draft.addNegative(custom.negative.replace(/[\r\n;]+/g, ','));
  }
}
