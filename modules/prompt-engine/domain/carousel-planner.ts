import { z } from 'zod';
import { CONTENT_RULES_TEXT } from './content-rules';
import { ValidationError } from '@ellie/core';
import {
  CART_CTA,
  CarouselPlan,
  type CarouselLanguage,
  type CarouselPlanInput,
  type CarouselPlanner,
  type OfferText,
  type PlannerRequest,
} from '../contracts';
import { reviewCarouselPlan } from './copy-check';
import { copyPrinciplesBlock, feedbackBlock } from './copy-principles';

const LANGUAGE_NAME: Record<CarouselLanguage, string> = { nl: 'Dutch', en: 'English', de: 'German', fr: 'French' };

/** The model writes everything except the language and the button text (`CART_CTA`), which we set ourselves. */
const PlanOutput = CarouselPlan.omit({ language: true }).extend({ conversion: CarouselPlan.shape.conversion.omit({ cta: true }) });
const RESPONSE_SCHEMA = z.toJSONSchema(PlanOutput, { target: 'draft-7', unrepresentable: 'any' }) as Record<string, unknown>;

/**
 * Writes the instructions for the carousel planner (a text model) and validates its answer.
 * This is where the "independent" creative thinking is specified: the model infers who uses the
 * product, which everyday frustration it removes, and builds a three-slide story around it.
 */
export class CarouselPlannerV1 implements CarouselPlanner {
  readonly version = 'carousel-planner-1.1.0';

  request(input: CarouselPlanInput): PlannerRequest {
    const language = LANGUAGE_NAME[input.language];
    const system = [
      'You are a senior performance-marketing creative for TikTok Shop. You plan 3-slide product carousels that stop the scroll and convert.',
      'Think independently: from the product alone, work out who buys it, in which everyday situation they need it, and which concrete frustration it removes. Pick the most widely recognisable situation, not a niche one.',
      'Slide 1 (problem): a relatable moment where the frustration is obvious at a glance. The product itself is NOT in this scene. Short, empathetic copy in the second person ("you").',
      'Slide 2 (solution): the same person, now happy, using or wearing the product so the problem is solved. Headline plus one or two short lines on what it is and why it works, and one close-up detail that proves it (material, texture, mechanism).',
      'Slide 3 (conversion): the product as the hero with the same person, the product name as a big title, 3–5 short benefits each with one fitting icon, a short claim (e.g. affordable, flattering, best value), and a call-to-action button (its text is fixed, so you do not write it).',
      'Rules: every claim must follow from the product name and description; never invent medical, health or legal claims, prices, discounts or certifications. Keep copy short enough to read on a phone. No emojis or hashtags. Use the brand and product name exactly as given.',
      'Never invent urgency or scarcity: no deadlines, "only today", "while the deal lasts", "while stocks last", "last chance" or "almost sold out", unless the seller’s direction states a deadline. Nobody knows when a deal ends or how much stock is left.',
      'The persona is ONE specific, strikingly attractive and photogenic person (age range, look, hair, typical clothing) who fits the target audience — someone viewers stop scrolling for; describe them so they can be drawn identically on all three slides.',
      'Scenes describe what the camera sees: setting, action, expression, light and mood, in English, in one or two sentences each, with no text in them.',
      `Write all on-image copy (headlines, captions, lines, title, benefits, claim) in ${language}. Write the persona and scenes in English.`,
      CONTENT_RULES_TEXT,
    ].join('\n');

    const prompt = [productLines(input), 'The attached photo (if any) shows the product. Plan the carousel.'].join('\n');

    return { system, prompt, responseSchema: RESPONSE_SCHEMA };
  }

  parse(output: unknown, language: CarouselLanguage): CarouselPlan {
    return parsePlan(output, language);
  }

  /** V1 has no copy review (kept as the A/B baseline). */
  review(): string[] {
    return [];
  }
}

/**
 * The model first fills in a hidden `strategy` (the buyer, the moment, the open question, the
 * doubt, the concrete details): JSON is written in schema order, so the copy is reasoned from it.
 * The strategy is dropped when parsing; the Studio only ever sees the CarouselPlan.
 */
const Strategy = z.object({
  buyer: z.string().describe('The one buyer you write for: who they are, what they already know, what bothers them.'),
  moment: z.string().describe('The concrete everyday moment the frustration happens.'),
  openQuestion: z.string().describe('The question slide 1 leaves open in the buyer’s mind, which slide 2 answers.'),
  doubt: z.string().describe('The doubt this product raises for the buyer, and the fact from the product information that answers it.'),
  details: z.array(z.string()).describe('Concrete details from the product information (figures, materials, how it works) the copy can use.'),
});
const PlanOutputV2 = z.object({ strategy: Strategy, ...PlanOutput.shape });
const RESPONSE_SCHEMA_V2 = z.toJSONSchema(PlanOutputV2, { target: 'draft-7', unrepresentable: 'any' }) as Record<string, unknown>;

/**
 * V2: the same three-slide story, written from the shared copy principles (one buyer, every slide
 * earns the next swipe, concrete details from the product information, the buyer's doubt
 * answered) and reasoned through a hidden strategy first. `review` feeds one rewrite.
 */
export class CarouselPlannerV2 implements CarouselPlanner {
  readonly version = 'carousel-planner-2.3.0';

  request(input: CarouselPlanInput, feedback?: readonly string[]): PlannerRequest {
    const language = LANGUAGE_NAME[input.language];
    const system = [
      'You are a senior performance-marketing creative for TikTok Shop. You plan 3-slide product carousels that stop the scroll and convert.',
      copyPrinciplesBlock(),
      'Think independently: from the product alone, work out who buys it, in which everyday situation they need it, and which concrete frustration it removes. Pick the most widely recognisable situation, not a niche one.',
      'Fill in "strategy" first. It is never shown to anyone; it is how you think. Then write the slides from it.',
      'A carousel is read swipe by swipe: each slide must make the next one necessary.',
      'Slide 1 (problem) is the hook: a relatable moment where the frustration is obvious at a glance. The product is NOT in this scene and is not named in the copy. The headline names that specific moment or feeling in the buyer’s own words (never a bare label like "The problem") and leaves your open question unanswered. Captions: short, empathetic, second person ("you").',
      'Slide 2 (solution) answers slide 1: the same person, now happy, using or wearing the product so the problem is solved. Headline plus one or two short lines on what it is and why it works, built on a concrete detail from the product information; answer the buyer’s doubt here. One close-up detail that proves it (material, texture, mechanism).',
      'Slide 3 (conversion): the product as the hero with the same person, the product name as a big title, 3–5 benefits that are specific to THIS product (each with one fitting icon), a short claim (e.g. affordable, flattering, best value), and a call-to-action button (its text is fixed, so you do not write it).',
      'Rules: every claim must follow from the product name and description; never invent medical, health or legal claims, prices, discounts, certifications or numbers (only use numbers that appear in the product information). Keep copy short enough to read on a phone. No emojis or hashtags. Use the brand and product name exactly as given.',
      'Never invent urgency or scarcity: no deadlines, "only today", "while the deal lasts", "while stocks last", "last chance" or "almost sold out", unless the seller’s direction states a deadline. Nobody knows when a deal ends or how much stock is left.',
      'The persona is ONE specific, strikingly attractive and photogenic person (age range, look, hair, typical clothing) who fits the buyer — someone viewers stop scrolling for; describe them so they can be drawn identically on all three slides.',
      'Scenes describe what the camera sees: setting, action, expression, light and mood, in English, in one or two sentences each, with no text in them.',
      `Write all on-image copy (headlines, captions, lines, title, benefits, claim) in ${language}. Write the strategy, persona and scenes in English.`,
      CONTENT_RULES_TEXT,
    ].join('\n\n');

    const prompt = [productLines(input, 'v2'), feedbackBlock(feedback), 'The attached photo (if any) shows the product. Plan the carousel.'].filter(Boolean).join('\n');
    return { system, prompt, responseSchema: RESPONSE_SCHEMA_V2 };
  }

  parse(output: unknown, language: CarouselLanguage): CarouselPlan {
    return parsePlan(output, language);
  }

  review(plan: CarouselPlan, input: CarouselPlanInput): string[] {
    return reviewCarouselPlan(plan, input.product, input.direction);
  }
}

/** The product, brand feel, avatar, offer and seller direction, one per line (shared by V1 and V2). */
function productLines(input: CarouselPlanInput, offerWording: 'v1' | 'v2' = 'v1'): string {
  return [
    `Product: ${input.product.name}`,
    `Brand: ${input.product.brand}`,
    input.product.description ? `Description: ${input.product.description}` : 'Description: (none — infer from the name, brand and photo)',
    input.product.brandStyle
      ? `Brand feel: ${input.product.brandStyle.mood}. Match the tone of the copy to it (e.g. premium = calm and refined, sporty = punchy).`
      : null,
    input.avatar ? `The person must be: ${input.avatar}. Base the persona on this person.` : null,
    input.offer ? offerLine(input.offer, offerWording) : null,
    input.direction?.trim() ? `Extra direction from the seller: ${input.direction.trim()}` : null,
  ]
    .filter(Boolean)
    .join('\n');
}

/** Repairs near misses and validates; unknown keys (the V2 strategy) are dropped. */
function parsePlan(output: unknown, language: CarouselLanguage): CarouselPlan {
  const repaired = repair(output);
  // The button always reads the cart line (`CART_CTA`); the model doesn't write it.
  const conversion = repaired.conversion && typeof repaired.conversion === 'object' ? repaired.conversion : {};
  const result = CarouselPlan.safeParse({ ...repaired, conversion: { ...conversion, cta: CART_CTA[language] }, language });
  if (!result.success) throw new ValidationError(`The carousel plan was incomplete (${result.error.issues[0]?.path.join('.') ?? 'unknown'}). Try again.`);
  return result.data;
}

/** The deal is drawn on slide 3 separately: the copy may build on it, but never repeats or invents numbers. */
function offerLine(offer: OfferText, wording: 'v1' | 'v2'): string {
  const what = [
    offer.deal ? `deal "${offer.deal}"` : null,
    offer.bundle ? `bundle deal "${offer.bundle}"` : null,
    offer.wasPrice ? `normally ${offer.wasPrice}` : null,
    offer.price ? `now ${offer.price}` : null,
    offer.shipping ? `"${offer.shipping}"` : null,
  ]
    .filter(Boolean)
    .join(', ');
  const shown = `There is a price offer (${what}). Slide 3 shows it separately as a price block, so do not put prices, percentages, the deals or free shipping in any copy.`;
  if (wording === 'v1') return `${shown} Let the claim create urgency around the deal instead (e.g. "Only while the deal lasts").`;
  // We don't know when the deal ends or how much stock there is: point at the value, never a deadline.
  return `${shown} The claim may lean on the deal in your own words, tied to what this product does for the buyer, but never with a time limit or scarcity: nobody knows when it ends.`;
}

/** Shortens over-long strings (at a word) and trims over-long lists, so a near miss isn't a failure. */
function repair(value: unknown): Record<string, unknown> {
  const limits: Record<string, number> = { headline: 40, title: 30, claim: 36, cta: 36, label: 30, persona: 300, scene: 500, detail: 200 };
  const listLimits: Record<string, number> = { captions: 2, lines: 2, benefits: 5 };
  const itemLimits: Record<string, number> = { captions: 70, lines: 80 };
  const cut = (text: string, max: number) => {
    const t = text.trim();
    if (t.length <= max) return t;
    const slice = t.slice(0, max);
    const space = slice.lastIndexOf(' ');
    return (space > max * 0.6 ? slice.slice(0, space) : slice).replace(/[\s,;:.–-]+$/, '');
  };
  const walk = (node: unknown, key = ''): unknown => {
    if (typeof node === 'string') return limits[key] ? cut(node, limits[key]) : node;
    if (Array.isArray(node)) {
      const list = listLimits[key] ? node.slice(0, listLimits[key]) : node;
      return list.map((item) => (typeof item === 'string' && itemLimits[key] ? cut(item, itemLimits[key]) : walk(item)));
    }
    if (node && typeof node === 'object') return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, walk(v, k)]));
    return node;
  };
  const repaired = walk(value);
  return repaired && typeof repaired === 'object' && !Array.isArray(repaired) ? (repaired as Record<string, unknown>) : {};
}

/** A fixed, valid plan for fake providers and tests (no network, no cost). */
export function sampleCarouselPlan(input: CarouselPlanInput): CarouselPlan {
  const name = input.product.name.slice(0, 30);
  return {
    language: input.language,
    persona: 'A friendly woman in her late twenties with shoulder-length brown hair, wearing a cream knit sweater.',
    problem: {
      scene: 'In a cosy living room at night she looks frustrated at a task that keeps going wrong.',
      headline: 'The problem:',
      captions: ['You want it to just work…', '…but every time it lets you down.'],
    },
    solution: {
      scene: `She smiles, holding ${name} in the same living room, the problem clearly solved.`,
      headline: 'The solution',
      lines: [`${name} makes it easy.`, 'Made to last, simple to use.'],
      detail: 'A close-up of the product showing its quality material and finish.',
    },
    conversion: {
      scene: `She presents ${name} proudly in a bright, styled room.`,
      title: name,
      benefits: [
        { label: 'Easy to use', icon: 'check' },
        { label: 'High quality', icon: 'star' },
        { label: 'Lasts long', icon: 'clock' },
      ],
      claim: 'Affordable and reliable',
      cta: CART_CTA[input.language],
    },
  };
}
