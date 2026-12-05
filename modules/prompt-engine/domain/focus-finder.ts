import { z } from 'zod';
import type { FocusArea, FocusFinder, PlannerRequest } from '../contracts';

/** What a part is: the editor keeps heads and insets free even when nothing else fits. */
const Kind = z.enum(['head', 'product', 'inset', 'other']);
const Box = z.object({
  label: Kind,
  ymin: z.number(),
  xmin: z.number(),
  ymax: z.number(),
  xmax: z.number(),
});
const Output = z.object({ boxes: z.array(Box).max(6) });
const RESPONSE_SCHEMA = z.toJSONSchema(Output, { target: 'draft-7' }) as Record<string, unknown>;

/** Boxes smaller than this (fraction of the image, per side) are noise; text may cover them. */
const MIN_SIDE = 0.02;

/**
 * Finds what overlay text must never cover on a generated carousel photo: where things are, nothing
 * more (no identification of who a person is). Coordinates come back on Gemini's 0–1000 grid
 * (y first), which vision models locate most reliably.
 */
export class FocusFinderV1 implements FocusFinder {
  readonly version = 'focus-finder-1.0.0';

  request(): PlannerRequest {
    const system = [
      'You locate the important parts of a photo so that text can be placed around them without covering them.',
      'Return one bounding box per important part, at most 4, each with its label:',
      '- head: the person’s head (face and hair) if a person is shown;',
      '- product: the item being sold, as held or worn (for clothing worn on the body, the part of the body that shows it, e.g. the legs for tights);',
      '- inset: a circular close-up inset, if the photo has one;',
      '- other: anything else the viewer must see to understand the photo (for example a hand gesture that tells the story).',
      'Do not identify or describe who a person is. Boxes are tight around each part.',
      'Coordinates: integers on a 0–1000 grid of the image, ymin/xmin top-left, ymax/xmax bottom-right.',
    ].join('\n');
    return { system, prompt: 'Locate the important parts of this photo.', responseSchema: RESPONSE_SCHEMA };
  }

  /** The parts as fractions of the image (clamped); null when the answer has none usable. */
  parse(output: unknown): FocusArea[] | null {
    const parsed = Output.safeParse(output);
    if (!parsed.success) return null;
    const clamp = (v: number) => Math.min(1, Math.max(0, v / 1000));
    const areas = parsed.data.boxes
      .map((b) => {
        const [x0, x1] = [clamp(Math.min(b.xmin, b.xmax)), clamp(Math.max(b.xmin, b.xmax))];
        const [y0, y1] = [clamp(Math.min(b.ymin, b.ymax)), clamp(Math.max(b.ymin, b.ymax))];
        return { label: b.label, x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
      })
      .filter((a) => a.w >= MIN_SIDE && a.h >= MIN_SIDE);
    return areas.length ? areas : null;
  }
}

/** Fake text-model answer: a head near the top centre and the product in the middle. */
export function fakeFocusAnswer(): unknown {
  return {
    boxes: [
      { label: 'head', ymin: 180, xmin: 400, ymax: 340, xmax: 600 },
      { label: 'product', ymin: 420, xmin: 360, ymax: 760, xmax: 660 },
    ],
  };
}
