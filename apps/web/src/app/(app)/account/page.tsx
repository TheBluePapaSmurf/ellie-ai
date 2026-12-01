import type { Metadata } from 'next';
import { Suspense } from 'react';
import { BillingPage } from '@ellie/mod-billing/ui';

export const metadata: Metadata = { title: 'Account' };

export default function AccountPage() {
  // BillingPage reads ?checkout=… (search params) on the client.
  return (
    <Suspense>
      <BillingPage />
    </Suspense>
  );
}
