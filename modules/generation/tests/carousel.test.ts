import { describe, expect, it } from 'vitest';
import { CAROUSEL_SLIDE_ONE_REF, isChained, resolveSlideOne, roleOfSlide, startsBlocked } from '../domain/carousel';

describe('carousel rules', () => {
  it('orders the slides problem → solution → conversion', () => {
    expect([0, 1, 2].map(roleOfSlide)).toEqual(['problem', 'solution', 'conversion']);
  });

  it('chains slides 2–3 behind slide 1 only without a saved avatar', () => {
    expect(isChained(false)).toBe(true);
    expect([0, 1, 2].map((i) => startsBlocked(i, isChained(false)))).toEqual([false, true, true]);
    expect([0, 1, 2].map((i) => startsBlocked(i, isChained(true)))).toEqual([false, false, false]);
  });

  it('points only the slide-1 placeholder at the stored image', () => {
    const refs = [
      { role: 'PRODUCT_REFERENCE', imageId: 'p1', storageKey: 'products/p1.png', contentType: 'image/png' },
      { role: 'AVATAR_IDENTITY_REFERENCE', imageId: CAROUSEL_SLIDE_ONE_REF, storageKey: '', contentType: 'image/png' },
    ];
    expect(resolveSlideOne(refs, { storageKey: 'users/u/slide1.webp', contentType: 'image/webp' })).toEqual([
      refs[0],
      { role: 'AVATAR_IDENTITY_REFERENCE', imageId: CAROUSEL_SLIDE_ONE_REF, storageKey: 'users/u/slide1.webp', contentType: 'image/webp' },
    ]);
  });
});
