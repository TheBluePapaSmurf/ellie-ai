import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ExtensionConnect } from '@ellie/mod-post-scheduler/ui';
import { canUseDailyDrops } from '@/lib/daily-access';

export const metadata: Metadata = { title: 'Connect the browser extension' };

/**
 * Legacy connect URL: extensions built before 2026-12-08 open this page (their content script only
 * runs here). Outside the admin panel's layout on purpose, so custom-plan customers can connect too.
 * New builds use /extension/connect.
 */
export default async function Page() {
  if (!(await canUseDailyDrops())) notFound();
  return <ExtensionConnect />;
}
