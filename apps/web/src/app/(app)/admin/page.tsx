import type { Metadata } from 'next';
import { AdminOverview } from '@ellie/mod-admin/ui';

export const metadata: Metadata = { title: 'Admin' };

export default function Page() {
  return <AdminOverview />;
}
