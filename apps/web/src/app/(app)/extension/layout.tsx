import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { canUseDailyDrops } from '@/lib/daily-access';

/** The Chrome extension serves Daily Drops: same audience (admins and custom-plan customers). The API enforces it too. */
export default async function ExtensionLayout({ children }: { children: ReactNode }) {
  if (!(await canUseDailyDrops())) notFound();
  return children;
}
