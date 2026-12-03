import { MAX_PRODUCT_IMAGES, MIN_PRODUCT_IMAGES, type ImageRef } from '../contracts';

import { assertOwnUpload, planImageList, uploadPrefix, type ImageListPlan } from '@ellie/core';

export { assertOwnUpload, uploadPrefix };
export type ImagePlan = ImageListPlan;

/** The product's ordered photo list (position 0 = cover) as keep/add/remove changes. */
export function planImages(requested: readonly ImageRef[], existing: readonly { id: string }[], userId: string): ImagePlan {
  return planImageList(requested, existing, userId, { min: MIN_PRODUCT_IMAGES, max: MAX_PRODUCT_IMAGES, noun: 'product' });
}

export function productImageKeys(userId: string, productId: string, imageId: string, extension: string) {
  const base = `users/${userId}/products/${productId}/${imageId}`;
  return { original: `${base}.${extension}`, thumb: `${base}_512.webp` };
}
