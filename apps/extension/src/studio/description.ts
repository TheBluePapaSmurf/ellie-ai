/**
 * Is the whole post text in TikTok's description field? (pure, tested). TikTok may redraw the form
 * after the upload and lose the text, so the check covers the full caption and every hashtag, not
 * just the start. Whitespace (Draft.js blocks, non-breaking spaces) doesn't count.
 */

/** Zero-width characters Draft.js or TikTok may leave in the text (\s doesn't cover them). */
const ZERO_WIDTH = new RegExp([0x200b, 0x200c, 0x200d, 0xfeff].map((code) => String.fromCharCode(code)).join('|'), 'g');

function normalise(text: string): string {
  return text.normalize('NFC').replace(ZERO_WIDTH, '').replace(/\s+/g, ' ').trim().toLowerCase();
}

/** The parts of the post that are missing from the field's text (empty = complete). */
export function missingFromDescription(fieldText: string, caption: string, hashtags: readonly string[]): string[] {
  const field = normalise(fieldText);
  const missing: string[] = [];
  const wanted = normalise(caption);
  if (wanted && !field.includes(wanted)) missing.push('caption');
  // A hashtag counts when it stands on its own ("#fit" isn't found inside "#fitness"), or as the
  // suggestion TikTok replaced it with (the same word + ≤ 2 letters, pickHashtag's rule).
  const words = field.split(/[\s]+/).map((w) => w.replace(/[.,!?;:]+$/, ''));
  for (const tag of hashtags) if (!words.some((word) => fitsHashtag(normalise(tag), word))) missing.push(tag);
  return missing;
}

/** `candidate` is `wanted` or the same word with at most 2 more letters (both with or without #). */
function fitsHashtag(wanted: string, candidate: string): boolean {
  const clean = (tag: string) => tag.trim().replace(/^#+/, '').toLowerCase();
  const target = clean(wanted);
  const tag = clean(candidate);
  if (!target || !tag) return false;
  if (tag === target) return true;
  return tag.startsWith(target) && tag.length - target.length <= 2 && /^\p{L}+$/u.test(tag.slice(target.length));
}

export function descriptionComplete(fieldText: string, caption: string, hashtags: readonly string[]): boolean {
  return missingFromDescription(fieldText, caption, hashtags).length === 0;
}

/**
 * TikTok's suggestion for a typed hashtag, when it fits: the hashtag itself, otherwise the same word
 * with at most 2 more letters (#hardloopshirt → #hardloopshirts). Never just the top suggestion
 * (#herenkleding must not become #herenonderkleding). Null = keep the typed text.
 */
export function pickHashtag(wanted: string, suggestions: readonly string[]): string | null {
  const clean = (tag: string) => tag.trim().replace(/^#+/, '').toLowerCase();
  const target = clean(wanted);
  if (!target) return null;
  const options = suggestions.map((s) => ({ raw: s, tag: clean(s) }));
  const exact = options.find((o) => o.tag === target);
  if (exact) return exact.raw;
  const close = options.filter((o) => fitsHashtag(target, o.tag));
  close.sort((a, b) => a.tag.length - b.tag.length);
  return close[0]?.raw ?? null;
}
