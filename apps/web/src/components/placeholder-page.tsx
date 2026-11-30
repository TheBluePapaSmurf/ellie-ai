import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { Button, Frame916 } from '@ellie/ui';

/** Temporary page for sections that arrive in later phases. Replaced by the module's own page. */
export async function PlaceholderPage({ title, message }: { title: string; message?: string }) {
  const t = await getTranslations('shell.placeholder');
  return (
    <div className="flex flex-col items-start gap-8 sm:flex-row sm:items-center sm:gap-12">
      <Frame916 guides className="w-32 shrink-0 bg-transparent" />
      <div className="flex max-w-md flex-col gap-3">
        <h1 className="font-display text-3xl font-semibold tracking-[-0.02em]">{title}</h1>
        <p className="text-ink-muted">{message ?? t('inProgress')}</p>
        <Button asChild variant="secondary" size="sm" className="mt-2 self-start">
          <Link href="/dashboard">{t('backToDashboard')}</Link>
        </Button>
      </div>
    </div>
  );
}
