import type { Metadata } from 'next';
import { AdminUsers } from '@ellie/mod-admin/ui';

export const metadata: Metadata = { title: 'Admin · Users' };

export default function Page() {
  return <AdminUsers />;
}
