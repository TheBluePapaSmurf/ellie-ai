import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { PlaceholderPage } from '@/components/placeholder-page';

export const metadata: Metadata = { title: 'Avatar Studio' };

export default async function Page() {
  const t = await getTranslations('shell');
  return <PlaceholderPage title={t('studio.avatar.title')} />;
}
