import type { BrandStyle } from '../contracts';

/**
 * Art direction for every piece of text and graphic Ellie adds to an image. With a house style,
 * everything follows the brand; without one, a neutral modern look (never a copied template).
 */
export function brandLook(style: BrandStyle | null | undefined): string {
  if (!style) {
    return 'Style the text and graphics in a clean, modern and legible way that matches the colours and mood of the photo.';
  }
  const p = style.palette;
  return (
    `Design all text and graphics in the brand's house style (${style.mood}). ` +
    `Headlines: ${style.typography.headline}. Other text: ${style.typography.body}. ` +
    `Colours: brand colour ${p.primary}, secondary ${p.secondary}, accent ${p.accent} for highlights such as buttons and badges, ` +
    `text ${p.text} on panels of ${p.background}. ` +
    `Graphic style: ${style.graphicStyle}. All text stays readable against what is behind it.`
  );
}

/**
 * How text and graphics are RENDERED, whatever their style: image models otherwise add glows,
 * halos, smudged paint and grainy brush textures around text, which look cheap and blur the letters.
 */
export const CRISP_TEXT =
  'Render all text and graphics crisply, like a clean vector layout placed over the photo: sharp letter edges, solid flat fills and clean outlines. ' +
  'Panels, badges and buttons are clean shapes (rounded rectangles, pills, circles) unless a brand graphic style asks for another shape, and then that shape is drawn clean and solid. ' +
  'No glow, halo, bloom or blur around text, and no smudges, stains, smears, spray or grainy paint texture on or behind it.';

export const CRISP_TEXT_NEGATIVE = 'glowing text, text halo, blurry text edges, smudges, smeared paint, grunge or brush texture behind text';
