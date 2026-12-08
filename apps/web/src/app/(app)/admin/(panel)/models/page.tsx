import type { Metadata } from 'next';
import { AdminModels } from '@ellie/mod-admin/ui';

export const metadata: Metadata = { title: 'Admin · Models' };

export default function Page() {
  return <AdminModels />;
}
