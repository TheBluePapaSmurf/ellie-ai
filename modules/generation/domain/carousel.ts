import { CAROUSEL_ROLES, type CarouselRole } from '@ellie/mod-prompt-engine/contracts';

/** Placeholder reference id for "slide 1 of this carousel", filled in once slide 1 exists. */
export const CAROUSEL_SLIDE_ONE_REF = 'carousel-slide-1';

export const CAROUSEL_SLIDES = CAROUSEL_ROLES.length;

export const roleOfSlide = (index: number): CarouselRole => CAROUSEL_ROLES[index]!;

/**
 * Without a saved avatar the person is invented on slide 1, so slides 2–3 wait for it and use it
 * as the face reference. With an avatar all slides share its portrait and run in parallel.
 */
export const isChained = (hasAvatar: boolean): boolean => !hasAvatar;

export const startsBlocked = (index: number, chained: boolean): boolean => chained && index > 0;

/** Points the slide-1 placeholder at the stored slide-1 image; other references are untouched. */
export function resolveSlideOne<T extends { imageId: string; storageKey: string; contentType: string }>(
  references: readonly T[],
  slideOne: { storageKey: string; contentType: string },
): T[] {
  return references.map((ref) => (ref.imageId === CAROUSEL_SLIDE_ONE_REF ? { ...ref, ...slideOne } : ref));
}
