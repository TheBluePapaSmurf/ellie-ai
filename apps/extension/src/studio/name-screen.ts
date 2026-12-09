import { STUDIO } from './selectors';

/** The "Productnaam" screen of the link dialog (tested against the captured HTML). */
export interface NameScreen {
  input: HTMLInputElement;
  /** TikTok's reason when it refuses the typed name ("Remove invalid characters: ®, ™"), else null. */
  refused(): string | null;
}

/**
 * The name screen inside the dialog, or null while products are still listed (the product search
 * field has the same input class). Never by its Dutch/English words: TikTok translates them.
 */
export function nameScreen(modal: Element | null): NameScreen | null {
  if (!modal || modal.querySelector(STUDIO.productRow)) return null;
  const input = modal.querySelector<HTMLInputElement>(STUDIO.productNameInput);
  if (!input) return null;
  const field = input.closest('.TUXFormField') ?? modal;
  return {
    input,
    refused() {
      const box = input.closest(STUDIO.productNameBox);
      const marked = input.getAttribute('aria-invalid') === 'true' || box?.getAttribute('data-has-error') === 'true';
      const text = (field.querySelector(STUDIO.productNameError)?.textContent ?? '').trim();
      // "Add" stays active for a refused name: only these marks say whether TikTok accepts it.
      if (!marked && !text) return null;
      return text || 'TikTok marked the name as invalid';
    },
  };
}
