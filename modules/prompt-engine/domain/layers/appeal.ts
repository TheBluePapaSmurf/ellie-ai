import type { PromptDraft } from '../prompt-draft';

/**
 * Every person Ellie creates is made for social media, where only eye-catching content gets
 * attention: strikingly attractive and photogenic — always within the chosen age, ethnicity,
 * body type and features, so diversity choices (plus size, 60+, freckles, vitiligo…) are kept,
 * just at their most flattering.
 */
export const PERSON_APPEAL =
  'The person is strikingly attractive and photogenic, like a model in a premium social-media campaign: well-proportioned, ' +
  'balanced features, clear glowing skin, well-groomed and styled hair, bright, expressive eyes and a magnetic presence (the expression itself follows the scene). ' +
  'Keep every described trait (age, ethnicity, body type, distinctive features) — shown at their most flattering, never caricatured.';

const APPEAL_NEGATIVES = 'unflattering angle, harsh shadows on the face, awkward expression, dull or tired skin, unkempt hair, unattractive styling';

/** Adds the appeal direction and its negatives (once per prompt). */
export function addPersonAppeal(draft: PromptDraft, layer: string): void {
  draft.add('subject', layer, PERSON_APPEAL);
  draft.addNegative(APPEAL_NEGATIVES);
}
