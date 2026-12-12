import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ProductLibrary } from '@ellie/mod-products/ui';

export const metadata: Metadata = { title: 'Products' };

export default function ProductsPage() {
  // The library keeps its filters in the address bar (useSearchParams needs a Suspense boundary).
  return (
    <Suspense>
      <ProductLibrary />
    </Suspense>
  );
}
