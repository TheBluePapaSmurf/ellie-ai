import type { LayerContext, PromptDraft, PromptLayer } from '../prompt-draft';
import { addAppealFor } from './appeal';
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
 * A user's own template: their master prompt IS the description of the image (instead of Ellie's
 * SubjectLayer). To make one prompt work with every product, placeholders are filled per product
 * (`{product}`, `{name}`, `{brand}`, `{description}`) and avatar (`{person}`); whatever the prompt
 * doesn't place itself is added in a short line, so the product is always named.
 *
 * Product fidelity (ProductConsistencyLayer), linked scene presets, the Studio brief, text and the
 * content rules still apply after it; Ellie's own art direction does not (the prompt decides).
 */
export class CustomTemplateLayer implements PromptLayer {
  readonly name = 'custom-template';

  apply({ input, presets, provider }: LayerContext, draft: PromptDraft): void {
    const custom = input.custom;
    if (!custom || !input.product) return;

    const { product } = input;
    const productWords = `the ${[product.brand, product.name].map((part) => part.trim()).filter(Boolean).join(' ')}`;
    const description = product.description?.trim() ?? '';
    const used = placeholdersIn(custom.positive);
    // A person is only described when the prompt asks for one or an avatar was chosen.
    const person = used.has('person') || input.avatar ? describePerson(input.avatar ?? null, presets, provider, draft) : null;
    const values: Record<string, string> = {
      product: productWords,
      name: product.name.trim(),
      brand: product.brand.trim(),
      description,
      person: person ?? '',
    };

    const prompt = custom.positive.replace(PLACEHOLDER, (whole, key: string) => values[key.toLowerCase()] ?? whole).trim();
    draft.add('subject', this.name, prompt);

    if (!used.has('product') && !used.has('name')) draft.add('subject', this.name, `The product in this image is ${productWords}.`);
    if (description && !used.has('description')) draft.add('subject', this.name, `About the product: ${description}`);
    if (input.avatar) {
      if (!used.has('person')) draft.add('subject', this.name, `The person in the image is ${person}.`);
      addAppealFor(draft, this.name, input.avatar);
    }

    // Negatives are a comma list; a user may also have put each on its own line.
    draft.addNegative(custom.negative.replace(/[\r\n;]+/g, ','));
  }
}
