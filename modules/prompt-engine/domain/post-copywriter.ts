import { z } from 'zod';
import {
  CART_CTA,
  MAX_CAPTION_LENGTH,
  MAX_HASHTAGS,
  type CarouselLanguage,
  type OfferText,
  type PlannerRequest,
  type PostCopy,
  type PostCopyInput,
  type PostCopywriter,
  endsWithCartCta,
  withCartCta,
} from '../contracts';

const LANGUAGE_NAME: Record<CarouselLanguage, string> = { nl: 'Dutch', en: 'English', de: 'German', fr: 'French' };

/** What each template's post is, so the copy fits the format. Unknown templates read as a product photo. */
const FORMAT: Record<string, string> = {
  'product-only': 'a product photo post (Instagram/TikTok feed): 2–4 short sentences, 6–10 hashtags',
  'person-with-product': 'a lifestyle photo of a person using the product (Instagram/TikTok feed): 2–4 short sentences, personal tone, 6–10 hashtags',
  'whatsapp-status': 'a WhatsApp Status: 1–2 short, personal sentences like a shop owner talking to customers, at most 3 hashtags',
  'product-carousel': 'a 3-slide carousel (problem → the product as the solution → why buy now): 3–5 sentences that make people swipe, 6–10 hashtags',
};

/** Loose on purpose: parse() repairs overflows instead of failing the whole batch. */
const Answer = z.object({
  posts: z.array(z.object({ ref: z.string(), caption: z.string(), hashtags: z.array(z.string()) })),
});
const RESPONSE_SCHEMA = z.toJSONSchema(Answer, { target: 'draft-7', unrepresentable: 'any', io: 'input' }) as Record<string, unknown>;

/**
 * Writes the caption and hashtags for each post of a Daily Drop, in one call per batch.
 * Instructions live here, server-only.
 */
export class PostCopywriterV1 implements PostCopywriter {
  readonly version = 'post-copywriter-1.1.0';

  request(input: PostCopyInput): PlannerRequest {
    const language = LANGUAGE_NAME[input.language];
    const system = [
      'You are a social-media copywriter for small webshops. You write the caption and hashtags that go with a product post.',
      `Write every caption in ${language}, in the natural voice of the shop: warm, concrete and benefit-first. No clichés like "game changer", no exaggerated health or medical claims.`,
      'Open with a hook that stops the scroll. Mention the product by name once. Use at most two emojis per caption.',
      `End every caption with a short call to action whose last words are exactly "${CART_CTA[input.language]}" (that sentence is always the last line; an emoji after it is fine).`,
      'Use only the price and deal texts given for a post, exactly as written. Never invent prices, discounts, stock or deadlines.',
      'Hashtags: a mix of product, category and audience tags in the caption language, lowercase, no spaces, each starting with #. Do not put hashtags inside the caption.',
      'Answer with one entry per post, using the post\'s ref exactly.',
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
      const body = post.caption.trim();
      if (!body) continue;
      // The cart line is always the last line: a long caption is cut before it, never through it.
      const fits = body.length <= MAX_CAPTION_LENGTH && endsWithCartCta(body, language);
      const caption = fits ? body : withCartCta(clip(body, MAX_CAPTION_LENGTH - CART_CTA[language].length - 4), language);
      copy.set(post.ref, { caption, hashtags: normaliseHashtags(post.hashtags) });
    }
    return copy;
  }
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

/** Cuts at the last sentence or word that fits. */
function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const sentence = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
  return sentence > max / 2 ? cut.slice(0, sentence + 1) : cut.slice(0, cut.lastIndexOf(' ')).trimEnd() + '…';
}
