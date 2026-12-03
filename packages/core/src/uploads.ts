import { ValidationError } from './errors';

/**
 * Direct browser uploads land under `uploads/<userId>/` (signed URL, a 1-day lifecycle rule removes
 * abandoned ones). A save request then refers to them by key, or to stored images by id.
 */
export function uploadPrefix(userId: string): string {
  return `uploads/${userId}/`;
}

/** Upload keys are scoped per user; anything else is rejected (no attaching other users' files). */
export function assertOwnUpload(uploadKey: string, userId: string): void {
  const prefix = uploadPrefix(userId);
  if (!uploadKey.startsWith(prefix) || uploadKey.includes('..') || uploadKey.length <= prefix.length) {
    throw new ValidationError('Invalid upload reference');
  }
}

export type ImageListRef = { id: string } | { uploadKey: string };

export interface ImageListPlan {
  /** Existing image ids to keep, with their new positions. */
  keep: { id: string; position: number }[];
  /** Upload keys to process into new images, with their positions. */
  add: { uploadKey: string; position: number }[];
  /** Existing image ids that are no longer referenced. */
  remove: string[];
}

/**
 * Turns the ordered image list of a save request into concrete changes. Order in the request =
 * display order (position 0 is the cover / main photo).
 */
export function planImageList(
  requested: readonly ImageListRef[],
  existing: readonly { id: string }[],
  userId: string,
  limits: { min: number; max: number; noun: string },
): ImageListPlan {
  if (requested.length < limits.min || requested.length > limits.max) {
    throw new ValidationError(`Add ${limits.min}–${limits.max} photos to the ${limits.noun}`);
  }
  const existingIds = new Set(existing.map((image) => image.id));
  const seen = new Set<string>();
  const plan: ImageListPlan = { keep: [], add: [], remove: [] };

  requested.forEach((ref, position) => {
    const identity = 'id' in ref ? ref.id : ref.uploadKey;
    if (seen.has(identity)) throw new ValidationError('The same photo is listed twice');
    seen.add(identity);
    if ('id' in ref) {
      if (!existingIds.has(ref.id)) throw new ValidationError(`Unknown photo for this ${limits.noun}`);
      plan.keep.push({ id: ref.id, position });
    } else {
      assertOwnUpload(ref.uploadKey, userId);
      plan.add.push({ uploadKey: ref.uploadKey, position });
    }
  });

  plan.remove = existing.filter((image) => !seen.has(image.id)).map((image) => image.id);
  return plan;
}
