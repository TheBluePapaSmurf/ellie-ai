'use client';

import { DealEditor } from '@ellie/mod-generation/ui';
import { ProductEditor } from '@ellie/mod-products/ui';

/** Composition: the product editor with the Studio's deal editor plugged in for the product's offer. */
export function ProductEditorPage({ productId }: { productId?: string }) {
  return (
    <ProductEditor
      productId={productId}
      renderDealEditor={(id, onChange) => <DealEditor productId={id} language="nl" onChange={onChange} />}
    />
  );
}
