import type { Metadata } from 'next';
import { Suspense } from 'react';
import { BillingPage } from '@ellie/mod-billing/ui';
import { CustomPlanUsage } from '@ellie/mod-custom-plans/ui';

export const metadata: Metadata = { title: 'Account' };

export default function AccountPage() {
  // BillingPage reads ?checkout=… (search params) on the client. A custom-plan user sees their usage instead of credits.
  return (
    <Suspense>
      <BillingPage customPlan={<CustomPlanUsage />} />
    </Suspense>
  );
}
