import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { canUseDailyDrops } from '@/lib/daily-access';

/** Daily Drops: hidden (404) for everyone but admins and custom-plan customers. The API enforces the same rule. */
export default async function DailyLayout({ children }: { children: ReactNode }) {
  if (!(await canUseDailyDrops())) notFound();
  return children;
}
