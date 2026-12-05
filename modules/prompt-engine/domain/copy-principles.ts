/**
 * How Ellie writes short on-image copy (carousel slides, headline suggestions): ways of thinking
 * about the viewer, never a template to fill in. Shared by every text-model writer so they all
 * argue from the same principles. Our own wording, tuned for TikTok Shop product images.
 */
export const COPY_PRINCIPLES: readonly string[] = [
  'Write for ONE specific buyer, as if you were sending this to them personally. No announcer voice, no greetings, no explaining what they already know.',
  'The viewer judges the copy piece by piece and leaves at the first piece that does not make them want the next. Every line has to earn the next one.',
  'Open a question in the viewer’s mind before you answer it, and only close it when something new has their attention.',
  'Be concrete: a number, a named moment, a material or a visible result from the product information beats a vague summary ("warm at -5 °C" beats "nice and warm"). Concrete details must come from the product information; never invent them, and never invent features either (a button, a setting, a material, a mechanism the product information doesn’t mention). Where the information runs out, describe the buyer’s experience instead.',
  'Make every line instantly understandable: everyday words, one idea per line, about nine words or fewer per sentence. If a twelve-year-old would ask "what does that mean?", rewrite it.',
  'Write the way a native speaker of the copy language actually talks: natural, idiomatic phrasing, never a literal translation from English.',
  'Cut anything that does not serve the promise of the opening, however good it sounds. No empty praise that fits any product ("high quality", "easy to use", "game changer").',
  'Know the doubt this product raises (does it fit me, does it really work, is it worth it) and answer it with a fact right where the doubt comes up.',
  'These are ways of thinking, not a format: reason from this product and this buyer every time. If the copy would still work with a different product swapped in, it is too generic.',
];

/** The principles as an instruction block for a system prompt. */
export function copyPrinciplesBlock(): string {
  return ['How you write:', ...COPY_PRINCIPLES.map((p) => `- ${p}`)].join('\n');
}

/** Review notes from a previous draft, as a rewrite instruction (empty when there are none). */
export function feedbackBlock(feedback: readonly string[] | undefined): string | null {
  if (!feedback?.length) return null;
  return ['Your previous answer had these problems. Write a new answer that fixes them and keeps what was good:', ...feedback.map((f) => `- ${f}`)].join('\n');
}
