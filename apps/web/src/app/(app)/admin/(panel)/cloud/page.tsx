import type { Metadata } from 'next';
import { AdminCloudUsage } from '@ellie/mod-admin/ui';

export const metadata: Metadata = { title: 'Admin · Cloud usage' };

export default function Page() {
  return <AdminCloudUsage />;
}
