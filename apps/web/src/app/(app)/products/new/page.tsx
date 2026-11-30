import type { Metadata } from 'next';
import { ProductEditor } from '@ellie/mod-products/ui';

export const metadata: Metadata = { title: 'New product' };

export default function NewProductPage() {
  return <ProductEditor />;
}
