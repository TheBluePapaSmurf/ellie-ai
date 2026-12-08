import type { Metadata } from 'next';
import { ProductEditorPage } from '../product-editor-page';

export const metadata: Metadata = { title: 'New product' };

export default function NewProductPage() {
  return <ProductEditorPage />;
}
