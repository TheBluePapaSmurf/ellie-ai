import type { Metadata } from 'next';
import { ProductLibrary } from '@ellie/mod-products/ui';

export const metadata: Metadata = { title: 'Products' };

export default function ProductsPage() {
  return <ProductLibrary />;
}
