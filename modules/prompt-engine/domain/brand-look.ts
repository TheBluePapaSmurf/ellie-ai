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
