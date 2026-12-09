import { z } from 'zod';
import { CONTENT_RULES_TEXT } from './content-rules';
import { ValidationError } from '@ellie/core';
import { CHAT_LIMITS, ChatScript, type CarouselLanguage, type ChatScriptInput, type ChatWriter, type OfferText, type PlannerRequest } from '../contracts';
import { reviewChatScript } from './copy-check';
import { copyPrinciplesBlock, feedbackBlock } from './copy-principles';

const LANGUAGE_NAME: Record<CarouselLanguage, string> = { nl: 'Dutch', en: 'English', de: 'German', fr: 'French' };

/**
 * The model first fills in a hidden `strategy` (who the two friends are, what the friend notices,
 * the doubt the deal answers): JSON is written in schema order, so the chat is reasoned from it.
 * Parsing drops it; the Studio only ever sees the ChatScript.
 */
const Strategy = z.object({
  friends: z.string().describe('The two friends: who they are (age, situation) and how they talk to each other.'),
  trigger: z.string().describe('What the friend notices about "me" thanks to the product (a result they can see, smell or feel) that makes them jealous or curious.'),
  doubt: z.string().describe('What the friend doubts (price, does it work, is it real) and the fact from the product information or the price that answers it.'),
});
const Output = z.object({ strategy: Strategy, ...ChatScript.omit({ language: true }).shape });
const RESPONSE_SCHEMA = z.toJSONSchema(Output, { target: 'draft-7', unrepresentable: 'any' }) as Record<string, unknown>;

/**
 * Writes the instructions for the chat writer (a text model) and validates its answer. The chat
 * sells by NOT sounding like an ad: two friends texting, one envious of something the product
 * did for the other, the deal shared as a product card, disbelief, and a pointer to the cart.
 */
export class ChatWriterV1 implements ChatWriter {
  readonly version = 'chat-writer-1.1.0';

  request(input: ChatScriptInput, feedback?: readonly string[]): PlannerRequest {
    const language = LANGUAGE_NAME[input.language];
    const system = [
      'You write short WhatsApp conversations between two friends for TikTok Shop ads. The screenshot of the chat IS the ad, so it must feel like a real, private chat someone screenshotted — never like marketing.',
      copyPrinciplesBlock(),
      'Fill in "strategy" first. It is never shown to anyone; it is how you think. Then write the chat from it.',
      'The story, in this order:',
      `- "before" (${CHAT_LIMITS.before.min}–${CHAT_LIMITS.before.max} messages): the friend opens by noticing something concrete that the product does for "me" (how they smell, look, sleep, what they made…) and is jealous or curious; they bring up a doubt, often the price ("I can’t afford that"). "Me" answers casually and shares the deal in one line, with the price when there is one.`,
      '- "card": the product card "me" sends right after: a bold title (the brand or product name, exactly as given) and one short line saying what is in it (e.g. "Set of 3 perfumes (3 × 50 ml)"), plus "scene": what the card’s photo shows.',
      `- "after" (${CHAT_LIMITS.after.min}–${CHAT_LIMITS.after.max} messages): the friend reacts with disbelief at the deal ("Wait what?! All 3 for that price??"), and the LAST message is from "me", telling them to tap the shopping cart below (that is where viewers buy on TikTok Shop).`,
      'Messages are short like real texts: mostly 3–12 words, casual spelling, the way friends actually text in that language. At most one emoji per message, and not in every message. No hashtags, no brand slogans, no feature lists.',
      'Rules: every claim must follow from the product information; never invent medical, health or legal claims, certifications, features or numbers. The only price you may mention is the one given; never invent other prices, discounts or comparisons with other brands.',
      'Never invent urgency or scarcity: no deadlines, "only today", "while stocks last" or "almost sold out", unless the seller’s direction states a deadline.',
      'The card scene describes a real, appealing product photo for the card (setting, light, mood, how the product stands), in English, in one or two sentences, with no text in it.',
      `"contactName" is the friend’s first name, common for the language. Write all messages, the card title and line in ${language}. Write the strategy and the scene in English.`,
      CONTENT_RULES_TEXT,
    ].join('\n\n');

    const prompt = [productLines(input), feedbackBlock(feedback), 'The attached photo (if any) shows the product. Write the chat.'].filter(Boolean).join('\n');
    return { system, prompt, responseSchema: RESPONSE_SCHEMA };
  }

  parse(output: unknown, language: CarouselLanguage): ChatScript {
    const result = ChatScript.safeParse({ ...repair(output), language });
    if (!result.success) throw new ValidationError(`The chat was incomplete (${result.error.issues[0]?.path.join('.') ?? 'unknown'}). Try again.`);
    return result.data;
  }

  review(script: ChatScript, input: ChatScriptInput): string[] {
    return reviewChatScript(script, input.product, input.offer ?? null, input.direction);
  }
}

function productLines(input: ChatScriptInput): string {
  return [
    `Product: ${input.product.name}`,
    `Brand: ${input.product.brand}`,
    input.product.description ? `Description: ${input.product.description}` : 'Description: (none — infer from the name, brand and photo)',
    input.offer ? offerLine(input.offer) : 'There is no price to show: do not mention any price or amount.',
    input.direction?.trim() ? `Extra direction from the seller: ${input.direction.trim()}` : null,
  ]
    .filter(Boolean)
    .join('\n');
}

/** The card shows the price itself; the chat may say it once, in the friends' own words. */
function offerLine(offer: OfferText): string {
  const what = [
    offer.deal ? `deal "${offer.deal}"` : null,
    offer.bundle ? `bundle deal "${offer.bundle}"` : null,
    offer.wasPrice ? `normally ${offer.wasPrice}` : null,
    offer.price ? `now ${offer.price}` : null,
    offer.shipping ? `"${offer.shipping}"` : null,
  ]
    .filter(Boolean)
    .join(', ');
  return `The product card shows this offer: ${what}. The chat may mention the price or deal once, exactly as given, or say it is less than a round amount just above it.`;
}

/** Shortens over-long strings (at a word) and trims over-long lists, so a near miss isn't a failure. */
function repair(value: unknown): Record<string, unknown> {
  const limits: Record<string, number> = { contactName: 20, title: 30, subtitle: 50, scene: 500, text: 110 };
  const listLimits: Record<string, number> = { before: CHAT_LIMITS.before.max, after: CHAT_LIMITS.after.max };
  const cut = (text: string, max: number) => {
    const t = text.trim();
    if (t.length <= max) return t;
    const slice = t.slice(0, max);
    const space = slice.lastIndexOf(' ');
    return (space > max * 0.6 ? slice.slice(0, space) : slice).replace(/[\s,;:–-]+$/, '');
  };
  const walk = (node: unknown, key = ''): unknown => {
    if (typeof node === 'string') return limits[key] ? cut(node, limits[key]) : node;
    if (Array.isArray(node)) return (listLimits[key] ? node.slice(0, listLimits[key]) : node).map((item) => walk(item));
    if (node && typeof node === 'object') return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, walk(v, k)]));
    return node;
  };
  const repaired = walk(value);
  return repaired && typeof repaired === 'object' && !Array.isArray(repaired) ? (repaired as Record<string, unknown>) : {};
}

const SAMPLE: Record<CarouselLanguage, { contactName: string; before: [string, string, string]; after: [string, string] }> = {
  nl: {
    contactName: 'Daan',
    before: ['Yo, waar heb jij dat vandaan?? 👀', 'Ik wil het ook, maar het is vast duur 😩', 'Viel echt mee, kijk 🔥'],
    after: ['Wacht wat?! Echt voor die prijs?? 😳', 'Yes. Tik op het winkelmandje hieronder'],
  },
  en: {
    contactName: 'Sam',
    before: ['Wait, where did you get that?? 👀', 'I want one but it’s probably expensive 😩', 'Not at all, look 🔥'],
    after: ['Hold on, for real?? 😳', 'Yep. Tap the shopping cart below'],
  },
  de: {
    contactName: 'Lena',
    before: ['Sag mal, woher hast du das?? 👀', 'Will ich auch, ist aber bestimmt teuer 😩', 'Gar nicht, schau 🔥'],
    after: ['Warte, echt?? 😳', 'Ja. Tipp unten auf den Warenkorb'],
  },
  fr: {
    contactName: 'Léa',
    before: ['Attends, tu l’as eu où ?? 👀', 'J’en veux un mais ça doit coûter cher 😩', 'Pas du tout, regarde 🔥'],
    after: ['Attends, sérieux ?? 😳', 'Oui. Appuie sur le panier en dessous'],
  },
};

/** A fixed, valid chat for fake providers and tests (no network, no cost). */
export function sampleChatScript(input: Pick<ChatScriptInput, 'product' | 'language'>): ChatScript {
  const sample = SAMPLE[input.language];
  const title = (input.product.brand.trim() || input.product.name).slice(0, 30);
  return {
    language: input.language,
    contactName: sample.contactName,
    before: [
      { from: 'friend', text: sample.before[0] },
      { from: 'friend', text: sample.before[1] },
      { from: 'me', text: sample.before[2] },
    ],
    card: {
      title,
      subtitle: input.product.name.slice(0, 50),
      scene: `${input.product.name} on a warm wooden table in soft evening light, with a cosy, blurred room behind it.`,
    },
    after: [
      { from: 'friend', text: sample.after[0] },
      { from: 'me', text: sample.after[1] },
    ],
  };
}
