import { AppError, ValidationError } from '@ellie/core';
import { isProviderError } from '@ellie/ai-providers';

export interface DraftSteps<T> {
  /** One text-model call; `feedback` = review notes on the previous draft (empty the first time). */
  ask(feedback: readonly string[]): Promise<unknown>;
  /** Validates the answer; throws ValidationError when it is unusable. */
  parse(json: unknown): T;
  /** Copy-quality notes on a usable draft (empty = fine). */
  review(draft: T): string[];
  /** Message when no draft could be made. */
  unavailable: string;
}

/**
 * Asks a text model for a draft, at most twice. The second call happens after a temporary
 * failure or an unusable answer (quiet retry), or with review notes when the first usable draft
 * has copy problems (one rewrite). A usable draft is never thrown away: if the rewrite fails or
 * comes back with more problems, the first draft is returned.
 */
export async function draftWithReview<T>(steps: DraftSteps<T>): Promise<T> {
  let first: { draft: T; notes: number } | null = null;
  let feedback: readonly string[] = [];
  for (let attempt = 1; ; attempt++) {
    try {
      const draft = steps.parse(await steps.ask(feedback));
      const notes = steps.review(draft);
      if (first) return notes.length <= first.notes ? draft : first.draft;
      if (notes.length === 0 || attempt >= 2) return draft;
      first = { draft, notes: notes.length };
      feedback = notes;
    } catch (error) {
      if (first) return first.draft;
      const retryable = (isProviderError(error) && error.retryable) || error instanceof ValidationError;
      if (attempt < 2 && retryable) continue;
      if (error instanceof ValidationError) throw error;
      throw new AppError('UNAVAILABLE', steps.unavailable);
    }
  }
}
