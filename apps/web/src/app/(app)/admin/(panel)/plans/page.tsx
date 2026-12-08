import type { Metadata } from 'next';
import { AdminPlans } from '@ellie/mod-admin/ui';

export const metadata: Metadata = { title: 'Admin · Plans' };

export default function Page() {
  return <AdminPlans />;
}
