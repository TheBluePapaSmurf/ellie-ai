import { PRODUCT_LOOK_PHOTOS } from '@ellie/mod-prompt-engine/contracts';

/** The photos a look is written from (cover first), as stored in `lookSource`. */
export function lookSourceOf(images: readonly { id: string }[]): string {
  return images
    .slice(0, PRODUCT_LOOK_PHOTOS)
    .map((image) => image.id)
    .join(',');
}

/** The look when it was written from the product's current photos; null = none or outdated. */
export function currentLook(product: { look: string | null; lookSource: string | null; images: readonly { id: string }[] }): string | null {
  if (!product.look || product.images.length === 0) return null;
  return product.lookSource === lookSourceOf(product.images) ? product.look : null;
}
