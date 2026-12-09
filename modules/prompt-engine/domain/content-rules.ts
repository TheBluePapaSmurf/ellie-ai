/**
 * Content rules for everything Ellie lets a model write or draw, in ONE place (our own wording).
 * Used by every text writer (post copy, carousel planner, chat writer, post planner, headlines) and
 * every image prompt (ContentRulesLayer, revisions). These are instructions to the model only;
 * finished images are not checked here.
 */

/** For text models: the copy and every image idea they write. */
export const CONTENT_RULES_TEXT = [
  'Content rules (always, above everything else):',
  '- Every person you write about or plan in an image is a clearly adult (18+). Never children, teenagers or anyone who looks younger than 18.',
  '- Nothing sexual, suggestive or nude: no seductive poses, no innuendo, no undressed bodies.',
  '- A product made for children or babies is shown and described on its own, never with a child using or wearing it.',
].join('\n');

/** For image models: one paragraph at the end of every prompt. */
export const CONTENT_RULES_IMAGE =
  'Content rules: every person in the image is clearly an adult (18+); no children, teenagers or anyone who looks under 18. Nothing sexual, suggestive or nude: people are fully and normally dressed for the setting, in natural, non-seductive poses. If the product is made for children or babies, show only the product, with no child in the image.';

/** For image models: the same rules as things to avoid. */
export const CONTENT_RULES_NEGATIVE = 'children, teenagers, anyone who looks under 18, nudity, sexual or suggestive content, seductive poses';
