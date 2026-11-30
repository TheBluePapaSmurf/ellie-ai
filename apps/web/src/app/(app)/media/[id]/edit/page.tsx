import type { Metadata } from 'next';
import { TextOverlayEditor } from '@ellie/mod-editor/ui';

export const metadata: Metadata = { title: 'Add text' };

export default async function EditMediaPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <TextOverlayEditor assetId={id} />;
}
