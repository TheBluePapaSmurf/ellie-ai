import type { Metadata } from 'next';
import { ExtensionSetup } from '@ellie/mod-post-scheduler/ui';

export const metadata: Metadata = { title: 'Admin · Extension' };

export default function Page() {
  return <ExtensionSetup />;
}
