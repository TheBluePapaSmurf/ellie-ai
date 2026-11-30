import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { DashboardPage } from '@ellie/mod-dashboard/ui';
import { getSessionUser } from '@/lib/session';

export const metadata: Metadata = { title: 'Dashboard' };

export default async function Dashboard() {
  const user = await getSessionUser();
  if (!user) redirect('/login');
  return <DashboardPage user={user} />;
}
