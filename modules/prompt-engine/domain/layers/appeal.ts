import type { AvatarSnapshot } from '../../contracts';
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

/**
 * The user's own avatar: flattering, but really them. Light, styling and a groomed look improve;
 * face, body and features stay exactly as in their photos (beautifying would make it someone else).
 */
export const SELF_FLATTERING =
  'Show this person at their best, the way a professional photographer would: soft, flattering light, well-groomed and styled hair, ' +
  'a natural, light retouch and a confident, relaxed presence. Never change who they are: keep their exact face, facial proportions, ' +
  'skin tone and texture, body shape, age and distinctive features as in the identity photos.';

const SELF_NEGATIVES = 'different person, altered facial features, changed face shape, slimmed or reshaped body, unflattering angle, harsh shadows on the face';

/** Self avatars get SELF_FLATTERING instead of PERSON_APPEAL; everyone else the regular appeal. */
export function addAppealFor(draft: PromptDraft, layer: string, avatar: AvatarSnapshot | null | undefined): void {
  if (avatar?.kind === 'self') {
    draft.add('subject', layer, SELF_FLATTERING);
    draft.addNegative(SELF_NEGATIVES);
    return;
  }
  addPersonAppeal(draft, layer);
}
