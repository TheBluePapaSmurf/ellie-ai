import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { AdminTabs } from '@ellie/mod-admin/ui';
import { getSessionUser } from '@/lib/session';

/** Admin area: hidden (404) for everyone but admins. The API enforces the same role on every endpoint. */
export default async function AdminLayout({ children }: { children: ReactNode }) {
  const user = await getSessionUser();
  if (user?.role !== 'admin') notFound();
  const t = await getTranslations('admin');
  return (
    <div className="flex flex-col gap-8">
      <h1 className="font-display text-3xl font-semibold tracking-tight">{t('title')}</h1>
      <AdminTabs />
      {children}
    </div>
  );
}
