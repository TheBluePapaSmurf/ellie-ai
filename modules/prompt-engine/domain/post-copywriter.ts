import { z } from 'zod';
import { CONTENT_RULES_TEXT } from './content-rules';
import {
  CART_CTA,
  MAX_HASHTAGS,
  TEXT_LIMITS,
  type CarouselLanguage,
  type OfferText,
  type PlannerRequest,
  type PostCopy,
  type PostCopyInput,
  type PostCopywriter,
  endsWithCartCta,
} from '../contracts';

const LANGUAGE_NAME: Record<CarouselLanguage, string> = { nl: 'Dutch', en: 'English', de: 'German', fr: 'French' };

/** What each template's post is, so the copy fits the format. Unknown templates read as a product photo. */
const FORMAT: Record<string, string> = {
  'product-only': 'a product photo post (Instagram/TikTok feed)',
  'person-with-product': 'a lifestyle photo of a person using the product (Instagram/TikTok feed), personal tone',
  'whatsapp-status': 'a WhatsApp Status, personal like a shop owner talking to customers',
  'whatsapp-chat': 'a screenshot of a WhatsApp chat between two friends about the product (relatable, a bit funny, like a real conversation)',
  'product-carousel': 'a 3-slide carousel (problem → the product as the solution → why buy now) that makes people swipe',
  'custom-image': 'a product photo post (TikTok/Instagram feed) made with the seller\'s own template',
  'custom-carousel': 'a photo carousel of several slides (TikTok/Instagram feed) made with the seller\'s own template',
};

/** A caption is ONE line: a short hook + the cart line. Longer answers are cut before the cart line. */
export const CAPTION_LINE_MAX = 150;
const HOOK_MAX = 80;

/** Loose on purpose: parse() repairs overflows instead of failing the whole batch. */
const Answer = z.object({
  posts: z.array(z.object({ ref: z.string(), headline: z.string().optional(), caption: z.string(), hashtags: z.array(z.string()) })),
});
const RESPONSE_SCHEMA = z.toJSONSchema(Answer, { target: 'draft-7', unrepresentable: 'any', io: 'input' }) as Record<string, unknown>;

/**
 * Writes the caption and hashtags for each post of a Daily Drop, in one call per batch.
 * Instructions live here, server-only.
 */
export class PostCopywriterV1 implements PostCopywriter {
  readonly version = 'post-copywriter-1.7.0';

  request(input: PostCopyInput): PlannerRequest {
    const language = LANGUAGE_NAME[input.language];
    const system = [
      'You are a social-media copywriter for small webshops. You write the caption and hashtags that go with a product post.',
      `Write every caption in ${language}, in the natural voice of the shop: warm, concrete and benefit-first. No clichés like "game changer", no exaggerated health or medical claims.`,
      `Every caption is exactly ONE line, no line breaks: one short hook sentence (at most ${HOOK_MAX} characters) that stops the scroll, says what kind of product this is and names one concrete detail from the product information (never a vague line that would fit any product), followed on the same line by "${CART_CTA[input.language]}". Nothing else. At most one emoji.`,
      `Also write a "headline": the short text printed ON the image (at most ${TEXT_LIMITS.headline} characters, in ${language}). Make it a question about the buyer's problem that this product solves, or a short concrete benefit. No price, no deal, no hashtags, no emoji, no quotation marks, and only facts from the product information.`,
      'Use only the price and deal texts given for a post, exactly as written. Never invent prices, discounts, stock or deadlines.',
      'Some posts carry the seller\'s own direction: follow it for tone, angle and words, as long as it keeps to these rules (one line, the cart line at the end, no invented facts).',
      `Hashtags: exactly ${MAX_HASHTAGS} hashtags per post that belong to THIS product: first the kind of product (#creatine, #airfryer, #toner), then its use or niche (#krachttraining, #koreaanseskincare), then one broad category (#fitness, #skincare). Never filler tags that say nothing about the product (#tiktokshop, #tiktok, #fyp, #viral). In the caption language where such a tag is common, otherwise the common English one. Lowercase, no spaces, each starting with #. Short words: no long compounds or product names glued together, no brand names, no shop names. Do not put hashtags inside the caption.`,
      'Answer with one entry per post, using the post\'s ref exactly.',
      CONTENT_RULES_TEXT,
    ].join('\n');
    const prompt = input.posts
      .map((post) =>
        [
          `ref: ${post.ref}`,
          `Format: ${FORMAT[post.templateId] ?? FORMAT['product-only']}`,
          `Product: ${post.product.name}`,
          `Brand: ${post.product.brand}`,
          post.product.description ? `Description: ${post.product.description.slice(0, 600)}` : null,
          post.offer ? `Price/deal on the image: ${describeOffer(post.offer)}` : null,
          post.direction ? `Seller's direction: ${post.direction.replace(/\s+/g, ' ').slice(0, 500)}` : null,
        ]
          .filter(Boolean)
          .join('\n'),
      )
      .join('\n\n');
    return { system, prompt: `Write the copy for these ${input.posts.length} posts.\n\n${prompt}`, responseSchema: RESPONSE_SCHEMA };
  }

  parse(output: unknown, refs: readonly string[], language: CarouselLanguage): Map<string, PostCopy> {
    const copy = new Map<string, PostCopy>();
    const answer = Answer.safeParse(output);
    if (!answer.success) return copy;
    const wanted = new Set(refs);
    for (const post of answer.data.posts) {
      if (!wanted.has(post.ref) || copy.has(post.ref)) continue;
      const caption = oneLineCaption(post.caption, language);
      if (!caption) continue;
      const headline = imageHeadline(post.headline);
      copy.set(post.ref, { caption, ...(headline ? { headline } : {}), hashtags: normaliseHashtags(post.hashtags) });
    }
    return copy;
  }
}

/** One clean line within TEXT_LIMITS.headline (cut at a word); null when nothing usable is left. */
export function imageHeadline(text: string | undefined): string | null {
  const line = (text ?? '').replace(/\s+/g, ' ').replace(/^["'“”‘’]+|["'“”‘’]+$/g, '').replace(/#\S+/g, '').trim();
  if (!line) return null;
  if (line.length <= TEXT_LIMITS.headline) return line;
  const cut = line.slice(0, TEXT_LIMITS.headline);
  const word = cut.lastIndexOf(' ');
  return (word > TEXT_LIMITS.headline / 2 ? cut.slice(0, word) : cut).replace(/[\s,;:–-]+$/, '');
}

/** "#Glow Skin" → "#glowskin"; drops empties and duplicates; at most MAX_HASHTAGS. */
export function normaliseHashtags(tags: readonly string[]): string[] {
  const seen = new Set<string>();
  for (const tag of tags) {
    const word = tag.replace(/^#+/, '').replace(/[\s#.,;:!?'"]+/g, '').toLowerCase();
    if (word) seen.add(`#${word}`);
    if (seen.size === MAX_HASHTAGS) break;
  }
  return [...seen];
}

function describeOffer(offer: OfferText): string {
  return [
    offer.price ? `price ${offer.price}` : null,
    offer.wasPrice ? `was ${offer.wasPrice}` : null,
    offer.deal,
    offer.bundle,
    offer.shipping,
  ]
    .filter(Boolean)
    .join(', ');
}

/**
 * The caption as ONE line ending with the cart line: line breaks become spaces, and a caption that
 * is too long keeps its first sentence(s) up to the limit, never cutting through the cart line.
 */
export function oneLineCaption(text: string, language: CarouselLanguage): string | null {
  const line = text.replace(/\s+/g, ' ').trim();
  if (!line) return null;
  if (line.length <= CAPTION_LINE_MAX && endsWithCartCta(line, language)) return line;
  const cta = CART_CTA[language];
  const at = endsWithCartCta(line, language) ? line.toLowerCase().lastIndexOf(cta.toLowerCase()) : -1;
  let hook = clip((at > 0 ? line.slice(0, at) : line).trim(), CAPTION_LINE_MAX - cta.length - 4);
  if (!hook) return `${cta} 🛒`;
  // "Stralende huid in één minuut" + cart line reads as two sentences.
  if (/[\p{L}\p{N}]$/u.test(hook)) hook += '.';
  return `${hook} ${cta} 🛒`;
}

/** Cuts at the last sentence or word that fits. */
function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const sentence = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
  return sentence > max / 2 ? cut.slice(0, sentence + 1) : cut.slice(0, cut.lastIndexOf(' ')).trimEnd() + '…';
}
