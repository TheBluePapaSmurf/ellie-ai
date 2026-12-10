import type { Metadata } from 'next';
import { AdminMargin } from '@ellie/mod-admin/ui';

export const metadata: Metadata = { title: 'Admin · Margin' };

export default function Page() {
  return <AdminMargin />;
}
