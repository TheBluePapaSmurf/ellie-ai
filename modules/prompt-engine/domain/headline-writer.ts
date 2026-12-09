import { z } from 'zod';
import { CONTENT_RULES_TEXT } from './content-rules';
import { ValidationError } from '@ellie/core';
import { TEXT_LIMITS, type CarouselLanguage, type HeadlineInput, type HeadlineWriter, type PlannerRequest } from '../contracts';
import { reviewHeadlines } from './copy-check';
import { copyPrinciplesBlock, feedbackBlock } from './copy-principles';

const LANGUAGE_NAME: Record<CarouselLanguage, string> = { nl: 'Dutch', en: 'English', de: 'German', fr: 'French' };
const COUNT = 3;

const Output = z.object({ headlines: z.array(z.string()).min(1).max(6) });
const RESPONSE_SCHEMA = z.toJSONSchema(Output, { target: 'draft-7' }) as Record<string, unknown>;

/**
 * Writes the instructions for the Studio's "write a headline for me" button. The headline speaks to
 * the buyer's problem as a question ("Want whiter teeth in 20 minutes?"), so the image answers it.
 */
export class HeadlineWriterV1 implements HeadlineWriter {
  readonly version = 'headline-writer-1.1.0';

  request(input: HeadlineInput): PlannerRequest {
    const language = LANGUAGE_NAME[input.language];
    const system = [
      'You write scroll-stopping on-image headlines for TikTok Shop product images.',
      'Work out from the product who buys it and which everyday problem or wish it solves. Each headline is ONE short question in the second person that names that problem or wish from the buyer’s point of view, so the image of the product feels like the answer.',
      `Examples of the style (English): "Want whiter teeth in just 20 minutes?", "Tired legs after a long day?", "Still struggling to sleep through the night?"`,
      `Write ${COUNT} different headlines, each from a different angle (the result, the frustration, the moment of use). Each at most ${TEXT_LIMITS.headline} characters including spaces, ending with a question mark.`,
      'Rules: every claim must follow from the product name and description; never invent numbers, times, medical, health or legal claims, prices or discounts. No emojis, hashtags or quotation marks. Do not use the brand name.',
      `Write the headlines in ${language}, in natural, casual wording a TikTok creator would use.`,
      CONTENT_RULES_TEXT,
    ].join('\n');
    const prompt = [
      `Product: ${input.product.name}`,
      `Brand: ${input.product.brand}`,
      input.product.description ? `Description: ${input.product.description}` : 'Description: (none — infer from the name and brand)',
      'Write the headlines.',
    ].join('\n');
    return { system, prompt, responseSchema: RESPONSE_SCHEMA };
  }

  parse(output: unknown): string[] {
    return parseHeadlines(output);
  }

  /** V1 has no copy review (kept as the A/B baseline). */
  review(): string[] {
    return [];
  }
}

/**
 * V2: written from the shared copy principles instead of fixed example headlines (which made every
 * suggestion sound alike), three distinct angles, concrete details only from the product
 * information. Still one problem question per headline (the Studio's headline style). `review`
 * feeds one rewrite.
 */
export class HeadlineWriterV2 implements HeadlineWriter {
  readonly version = 'headline-writer-2.2.0';

  request(input: HeadlineInput, feedback?: readonly string[]): PlannerRequest {
    const language = LANGUAGE_NAME[input.language];
    const system = [
      'You write scroll-stopping on-image headlines for TikTok Shop product images.',
      copyPrinciplesBlock(),
      'Work out from the product who buys it and which everyday problem or wish it answers. Each headline is the opening of the image: ONE short question in the second person, in the buyer’s own words, that names that problem or wish, so the image of the product feels like the answer.',
      `Write ${COUNT} different headlines, each from a different angle: the concrete moment the problem happens, the result the buyer wants, and the doubt that holds them back. Each at most ${TEXT_LIMITS.headline} characters including spaces and about ten words, ending with a question mark.`,
      'Use a concrete detail from the product information when there is one. Rules: every claim must follow from the product name and description; never invent numbers, times, medical, health or legal claims, prices or discounts (only use numbers that appear in the product information). No emojis, hashtags or quotation marks. Do not use the brand name.',
      `Write the headlines in ${language}, in natural, casual wording a TikTok creator would use.`,
      CONTENT_RULES_TEXT,
    ].join('\n\n');
    const prompt = [
      `Product: ${input.product.name}`,
      `Brand: ${input.product.brand}`,
      input.product.description ? `Description: ${input.product.description}` : 'Description: (none — infer from the name and brand)',
      feedbackBlock(feedback),
      'Write the headlines.',
    ]
      .filter(Boolean)
      .join('\n');
    return { system, prompt, responseSchema: RESPONSE_SCHEMA };
  }

  parse(output: unknown): string[] {
    return parseHeadlines(output);
  }

  review(headlines: readonly string[], input: HeadlineInput): string[] {
    return reviewHeadlines(headlines, input.product);
  }
}

function parseHeadlines(output: unknown): string[] {
  const parsed = Output.safeParse(output);
  const headlines = (parsed.success ? parsed.data.headlines : [])
    .map((h) => h.trim().replace(/^["'“”‘’]+|["'“”‘’]+$/g, '').trim())
    .filter((h) => h.length >= 3 && h.length <= TEXT_LIMITS.headline);
  const unique = [...new Set(headlines)].slice(0, COUNT);
  if (unique.length === 0) throw new ValidationError('No usable headline came back. Try again.');
  return unique;
}

/** Fixed suggestions for fake providers and tests (no network, no cost). */
export function sampleHeadlines(language: CarouselLanguage): string[] {
  return language === 'nl'
    ? ['Wil jij dit ook eindelijk opgelost?', 'Ben jij ook klaar met gedoe?', 'Zoek jij ook iets dat gewoon werkt?']
    : ['Want this finally sorted?', 'Tired of the hassle?', 'Looking for something that just works?'];
}
