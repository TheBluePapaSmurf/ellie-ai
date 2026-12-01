import type { Metadata } from 'next';
import { AvatarStudio } from '@ellie/mod-avatars/ui';

export const metadata: Metadata = { title: 'Avatar Studio' };

export default function AvatarStudioPage() {
  return <AvatarStudio />;
}
