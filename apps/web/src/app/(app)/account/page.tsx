import type { Metadata } from 'next';
import { Suspense } from 'react';
import { BillingPage } from '@ellie/mod-billing/ui';
import { CustomPlanUsage } from '@ellie/mod-custom-plans/ui';
import { UsageTable } from '@ellie/mod-generation/ui';
import { ExtensionAccountCard } from '@ellie/mod-post-scheduler/ui';
import { canUseDailyDrops } from '@/lib/daily-access';

export const metadata: Metadata = { title: 'Account' };

export default async function AccountPage() {
  // The Chrome extension has the Daily Drops audience (admins and custom-plan customers); the API checks it too.
  const extension = await canUseDailyDrops();
  // BillingPage reads ?checkout=… (search params) on the client. A custom-plan user sees their usage instead of credits.
  return (
    <Suspense>
      <BillingPage customPlan={<CustomPlanUsage />} usage={<UsageTable />} extras={extension ? <ExtensionAccountCard /> : null} />
    </Suspense>
  );
}
