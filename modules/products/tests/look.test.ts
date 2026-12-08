import { describe, expect, it } from 'vitest';
import { PRODUCT_LOOK_PHOTOS } from '@ellie/mod-prompt-engine/contracts';
import { currentLook, lookSourceOf } from '../domain/look';

const images = (ids: string[]) => ids.map((id) => ({ id }));

describe('product look', () => {
  it('names the photos it is written from, cover first, at most PRODUCT_LOOK_PHOTOS', () => {
    const ids = Array.from({ length: 9 }, (_, i) => `i${i}`);
    expect(lookSourceOf(images(ids))).toBe(ids.slice(0, PRODUCT_LOOK_PHOTOS).join(','));
  });

  it('is only used while the photos it was written from are still the first ones', () => {
    const product = { look: 'A red mug.', lookSource: 'a,b', images: images(['a', 'b']) };
    expect(currentLook(product)).toBe('A red mug.');
    expect(currentLook({ ...product, images: images(['b', 'a']) })).toBeNull(); // new cover
    expect(currentLook({ ...product, images: images(['a', 'b', 'c']) })).toBeNull(); // photo added
    expect(currentLook({ ...product, images: [] })).toBeNull();
    expect(currentLook({ ...product, look: null })).toBeNull();
  });
});
