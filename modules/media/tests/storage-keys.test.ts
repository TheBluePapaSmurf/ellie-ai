import { describe, expect, it } from 'vitest';
import { assetStorageKeys } from '../domain/storage-keys';

describe('assetStorageKeys', () => {
  it('lists original, thumbnails and the edited version once each', () => {
    expect(
      assetStorageKeys({
        storageKey: 'a.png',
        variants: { '256': 'a_256.webp', '512': 'a_512.webp', '1024': 'a_1024.webp' },
        displayKey: 'a_edit.png',
        displayVariants: { '256': 'a_edit_256.webp', '512': 'a_edit_512.webp', '1024': 'a_edit_1024.webp' },
      }),
    ).toEqual(['a.png', 'a_256.webp', 'a_512.webp', 'a_1024.webp', 'a_edit.png', 'a_edit_256.webp', 'a_edit_512.webp', 'a_edit_1024.webp']);
  });

  it('handles assets without an edited version', () => {
    expect(assetStorageKeys({ storageKey: 'a.png', variants: { '512': 'a_512.webp' }, displayKey: null, displayVariants: null })).toEqual(['a.png', 'a_512.webp']);
  });
});
