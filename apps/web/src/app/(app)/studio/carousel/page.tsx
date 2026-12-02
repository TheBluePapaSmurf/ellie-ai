'use client';

import { AvatarPicker } from '@ellie/mod-avatars/ui';
import { CarouselStudio } from '@ellie/mod-generation/ui';
import { ProductPicker } from '@ellie/mod-products/ui';

/** Composition: the carousel Studio with the products and avatars pickers plugged in. */
export default function CarouselPage() {
  return (
    <CarouselStudio
      renderProductPicker={(value, onChange) => <ProductPicker value={value} onChange={onChange} />}
      renderAvatarPicker={(value, onChange) => <AvatarPicker value={value} onChange={onChange} />}
    />
  );
}
