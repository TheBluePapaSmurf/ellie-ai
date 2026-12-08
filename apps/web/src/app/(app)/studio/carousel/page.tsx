'use client';

import { AvatarPicker } from '@ellie/mod-avatars/ui';
import { PostStudio } from '@ellie/mod-generation/ui';
import { ProductPicker } from '@ellie/mod-products/ui';

/** Composition: the post Studio (post templates, 2–3 slides) with the products and avatars pickers plugged in. */
export default function CarouselPage() {
  return (
    <PostStudio
      renderProductPicker={(value, onChange) => <ProductPicker value={value} onChange={onChange} />}
      renderAvatarPicker={(value, onChange) => <AvatarPicker value={value} onChange={onChange} />}
    />
  );
}
