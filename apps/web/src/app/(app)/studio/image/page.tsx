'use client';

import { AvatarPicker } from '@ellie/mod-avatars/ui';
import { SingleImageStudio } from '@ellie/mod-generation/ui';
import { ProductPicker } from '@ellie/mod-products/ui';

/** Composition: the generation Studio with the products and avatars pickers plugged in. */
export default function SingleImagePage() {
  return (
    <SingleImageStudio
      renderProductPicker={(value, onChange) => <ProductPicker value={value} onChange={onChange} />}
      renderAvatarPicker={(value, onChange) => <AvatarPicker value={value} onChange={onChange} />}
    />
  );
}
