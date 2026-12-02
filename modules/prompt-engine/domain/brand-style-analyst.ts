import { z } from 'zod';
import { NEAR_BLACK, NEAR_WHITE, ValidationError, contrastRatio, readableOn } from '@ellie/core';
import { BrandStyle, type BrandStyleAnalyst, type BrandStyleInput, type PlannerRequest } from '../contracts';

const Output = BrandStyle.omit({ source: true });
const RESPONSE_SCHEMA = z.toJSONSchema(Output, { target: 'draft-7', unrepresentable: 'any', io: 'input' }) as Record<string, unknown>;
const MIN_CONTRAST = 4.5;

/**
 * Reads a brand's house style from the product photos: palette roles (using the measured
 * colours), typography, graphic language and mood. Instructions live here, server-only.
 */
export class BrandStyleAnalystV1 implements BrandStyleAnalyst {
  readonly version = 'brand-style-analyst-1.0.0';

  request(input: BrandStyleInput): PlannerRequest {
    const system = [
      "You are a brand designer. From product photos you describe the brand's visual identity, so other designers can make social-media graphics that look like they come from the brand itself.",
      'Look at the packaging, label, logo and typography on the product. Ignore the photo background and props.',
      'Palette: use the measured colours (exact hex values from the product) wherever they fit a role. primary = the colour most associated with the brand; secondary = a supporting brand colour; accent = a colour for buttons, badges and prices that stands out but belongs to the brand; background = a calm colour for panels and cards that suits the brand (often a light or dark neutral from the packaging); text = a colour clearly readable on that background.',
      'Typography: describe the lettering style seen on the packaging in a few words each, for headlines and for body text (e.g. "heavy condensed sans-serif in all caps", "elegant thin serif", "rounded friendly sans-serif"). Do not name fonts.',
      'graphicStyle: how badges, labels, shapes and icons should look to match the packaging (shapes, corners, outlines, textures, ornaments, amount of white space).',
      'mood: three to five words for the brand feeling (e.g. "premium, calm, Japanese minimal" or "bold, energetic, sporty").',
      'Write in English. Keep every field short.',
    ].join('\n');
    const colors = input.measuredColors.length
      ? input.measuredColors.map((c) => `${c.hex} (${Math.round(c.share * 100)}%)`).join(', ')
      : '(none measured)';
    const prompt = [
      `Brand: ${input.product.brand}`,
      `Product: ${input.product.name}`,
      input.product.description ? `Description: ${input.product.description}` : null,
      `Measured product colours, most common first: ${colors}`,
      'The attached photos show the product. Describe the house style.',
    ]
      .filter(Boolean)
      .join('\n');
    return { system, prompt, responseSchema: RESPONSE_SCHEMA };
  }

  parse(output: unknown): BrandStyle {
    const result = Output.safeParse(output);
    if (!result.success) throw new ValidationError(`The house style was incomplete (${result.error.issues[0]?.path.join('.') ?? 'unknown'}).`);
    return ensureReadable({ ...result.data, source: 'detected' });
  }
}

/** Text must be readable on the background (WCAG AA); otherwise near-black or white is used. */
export function ensureReadable(style: BrandStyle): BrandStyle {
  const { text, background } = style.palette;
  if (contrastRatio(text, background) >= MIN_CONTRAST) return style;
  const fixed = readableOn(background) === NEAR_BLACK ? NEAR_BLACK : NEAR_WHITE;
  return { ...style, palette: { ...style.palette, text: fixed } };
}
