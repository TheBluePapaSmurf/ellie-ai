import type { Metadata } from 'next';
import { ProductEditorPage } from '../product-editor-page';

export const metadata: Metadata = { title: 'Edit product' };

export default async function EditProductPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ProductEditorPage productId={id} />;
}
