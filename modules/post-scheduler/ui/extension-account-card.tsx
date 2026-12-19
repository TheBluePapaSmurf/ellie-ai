'use client';

import { Download } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { ApiError, Button } from '@ellie/ui';
import { EXTENSION_PAGE_PATH } from '../contracts';
import { BROWSER_NAMES, useCurrentBrowser, useExtensionDownload } from './extension-setup';

/**
 * Account page: download the browser extension (for the browser in use) straight away. The page shows it only to users with
 * extension access (admins and custom-plan customers); the API enforces the same rule.
 */
export function ExtensionAccountCard() {
  const t = useTranslations('postScheduler.account');
  const browser = useCurrentBrowser();
  const { info, start } = useExtensionDownload(browser);
  return (
    <section className="flex flex-col gap-4 rounded-[var(--radius-panel)] bg-surface p-6 ring-1 ring-line">
      <div className="flex flex-col gap-1.5">
        <p className="text-sm font-semibold text-cyc">{t('title')}</p>
        <p className="max-w-2xl text-sm text-ink-muted">{t('intro')}</p>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <Button onClick={() => void start()} disabled={info.isFetching}>
          <Download aria-hidden className="size-4" />
          {info.isFetching ? t('preparing') : t('download', { browser: BROWSER_NAMES[browser] })}
        </Button>
        <Link className="text-sm font-medium text-cyc-strong underline" href={EXTENSION_PAGE_PATH}>
          {t('setupLink')}
        </Link>
      </div>
      {info.data && !info.data.available ? <p className="text-sm text-danger">{t('notBuilt')}</p> : null}
      {info.error ? <p className="text-sm text-danger">{info.error instanceof ApiError ? info.error.message : String(info.error)}</p> : null}
    </section>
  );
}
