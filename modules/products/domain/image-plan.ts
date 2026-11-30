import { ValidationError } from '@ellie/core';
import { MAX_PRODUCT_IMAGES, MIN_PRODUCT_IMAGES, type ImageRef } from '../contracts';

export interface ExistingImage {
  id: string;
}

export interface ImagePlan {
  /** Existing image ids to keep, with their new positions. */
  keep: { id: string; position: number }[];
  /** Upload keys to process into new images, with their positions. */
  add: { uploadKey: string; position: number }[];
  /** Existing image ids that are no longer referenced. */
  remove: string[];
}

/**
 * Turns the ordered image list from a save request into concrete changes.
 * Order in the request = display order (position 0 is the cover).
 */
export function planImages(
  requested: readonly ImageRef[],
  existing: readonly ExistingImage[],
  userId: string,
): ImagePlan {
  if (requested.length < MIN_PRODUCT_IMAGES || requested.length > MAX_PRODUCT_IMAGES) {
    throw new ValidationError(`A product needs ${MIN_PRODUCT_IMAGES}–${MAX_PRODUCT_IMAGES} photos`);
  }
  const existingIds = new Set(existing.map((image) => image.id));
  const seen = new Set<string>();
  const plan: ImagePlan = { keep: [], add: [], remove: [] };

  requested.forEach((ref, position) => {
    const identity = 'id' in ref ? ref.id : ref.uploadKey;
    if (seen.has(identity)) throw new ValidationError('The same photo is listed twice');
    seen.add(identity);

    if ('id' in ref) {
      if (!existingIds.has(ref.id)) throw new ValidationError('Unknown photo for this product');
      plan.keep.push({ id: ref.id, position });
    } else {
      assertOwnUpload(ref.uploadKey, userId);
      plan.add.push({ uploadKey: ref.uploadKey, position });
    }
  });

  plan.remove = existing.filter((image) => !seen.has(image.id)).map((image) => image.id);
  return plan;
}

/** Upload keys are scoped per user; anything else is rejected (no attaching other users' files). */
export function uploadPrefix(userId: string): string {
  return `uploads/${userId}/`;
}

export function assertOwnUpload(uploadKey: string, userId: string): void {
  const prefix = uploadPrefix(userId);
  if (!uploadKey.startsWith(prefix) || uploadKey.includes('..') || uploadKey.length <= prefix.length) {
    throw new ValidationError('Invalid upload reference');
  }
}

export function productImageKeys(userId: string, productId: string, imageId: string, extension: string) {
  const base = `users/${userId}/products/${productId}/${imageId}`;
  return { original: `${base}.${extension}`, thumb: `${base}_512.webp` };
}
