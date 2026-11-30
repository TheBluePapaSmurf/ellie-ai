import type { Metadata } from 'next';
import { MediaLibrary } from '@ellie/mod-media/ui';

export const metadata: Metadata = { title: 'Media' };

export default function MediaPage() {
  return <MediaLibrary />;
}
