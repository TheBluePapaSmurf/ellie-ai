'use client';

import { SingleImageStudio } from '@ellie/mod-generation/ui';
import { ProductPicker } from '@ellie/mod-products/ui';

/** Composition: the generation Studio with the products module's picker plugged in. */
export default function SingleImagePage() {
  return (
    <SingleImageStudio
      renderProductPicker={(value, onChange) => <ProductPicker value={value} onChange={onChange} />}
    />
  );
}
