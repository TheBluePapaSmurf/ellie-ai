import type { Metadata } from 'next';
import { ExtensionConnect } from '@ellie/mod-post-scheduler/ui';

export const metadata: Metadata = { title: 'Connect the browser extension' };

export default function Page() {
  return <ExtensionConnect />;
}
