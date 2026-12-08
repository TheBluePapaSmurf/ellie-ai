import type { Metadata } from 'next';
import { AdminPresets } from '@ellie/mod-admin/ui';

export const metadata: Metadata = { title: 'Admin · Prompt library' };

export default function Page() {
  return <AdminPresets />;
}
