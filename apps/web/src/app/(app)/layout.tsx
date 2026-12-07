import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { QueryProvider } from '@ellie/ui';
import { TopBar } from '@/components/top-bar';
import { canUseDailyDrops } from '@/lib/daily-access';
import { getSessionUser } from '@/lib/session';

/** Signed-in area: one session lookup per request (cached), shared by layout and pages. */
export default async function AppLayout({ children }: { children: ReactNode }) {
  const user = await getSessionUser();
  if (!user) redirect('/login');
  const [t, daily] = await Promise.all([getTranslations('shell'), canUseDailyDrops()]);

  return (
    <QueryProvider>
      <a
        href="#content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:bg-surface focus:px-3 focus:py-2"
      >
        {t('skipToContent')}
      </a>
      <TopBar user={user} showDaily={daily} />
      <main id="content" className="mx-auto max-w-6xl px-4 py-10 sm:px-6 sm:py-14">
        {children}
      </main>
    </QueryProvider>
  );
}
