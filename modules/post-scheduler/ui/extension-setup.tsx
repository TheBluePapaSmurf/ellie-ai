'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useFormatter, useTranslations } from 'next-intl';
import { EXTENSION_TOKENS_API, type ExtensionTokenDto } from '@ellie/mod-auth/contracts';
import { ApiError, Button, SegmentedControl, apiFetch } from '@ellie/ui';
import {
  EXTENSION_CONNECT_PATH,
  EXTENSION_DOWNLOAD_API,
  extensionBrowserFor,
  type ExtensionBrowser,
  type ExtensionDownloadDto,
} from '../contracts';

const TOKENS_KEY = ['extension', 'tokens'] as const;
/** Download links last 10 minutes on the server; ask for a fresh one after 4. */
const LINK_FRESH_MS = 4 * 60_000;

export const BROWSER_NAMES: Record<ExtensionBrowser, string> = { chrome: 'Chrome', firefox: 'Firefox' };

/** The browser this page runs in (Firefox, else Chrome); Chrome until the page has mounted. */
export function useCurrentBrowser(): ExtensionBrowser {
  const [browser, setBrowser] = useState<ExtensionBrowser>('chrome');
  useEffect(() => setBrowser(extensionBrowserFor(navigator.userAgent)), []);
  return browser;
}

/**
 * This environment's extension for one browser: whether it's there (and for Firefox whether it's
 * Mozilla-signed, which decides the install steps) plus a short-lived link; `start` downloads it.
 */
export function useExtensionDownload(browser: ExtensionBrowser) {
  const info = useQuery({
    queryKey: ['extension', 'download', browser],
    queryFn: () => apiFetch<ExtensionDownloadDto>(`${EXTENSION_DOWNLOAD_API}?browser=${browser}`),
    staleTime: LINK_FRESH_MS,
  });
  async function start() {
    const result = info.data && !info.isStale ? info.data : (await info.refetch()).data;
    if (result?.available) window.location.href = result.url;
  }
  return { info, start };
}

/** The extension page (/extension and Admin → Extension): pick the browser (preset to this one), download, install steps, connected browsers. */
export function ExtensionSetup() {
  const t = useTranslations('postScheduler.setup');
  const current = useCurrentBrowser();
  const [chosen, setChosen] = useState<ExtensionBrowser | null>(null);
  const browser = chosen ?? current;
  const name = BROWSER_NAMES[browser];
  const { info, start } = useExtensionDownload(browser);
  const signed = info.data?.available ? info.data.signed : false;

  return (
    <div className="flex max-w-3xl flex-col gap-8">
      <section className="flex flex-col gap-4">
        <h2 className="font-display text-2xl font-semibold">{t('title')}</h2>
        <p className="text-ink-muted">{t('intro')}</p>
        <SegmentedControl
          className="self-start"
          label={t('browserLabel')}
          value={browser}
          onChange={setChosen}
          options={[
            { value: 'chrome', label: 'Chrome' },
            { value: 'firefox', label: 'Firefox' },
          ]}
        />
        {browser === current ? <p className="text-sm text-ink-muted">{t('detected', { browser: name })}</p> : null}
        <Button className="self-start" onClick={() => void start()} disabled={info.isFetching}>
          {info.isFetching ? t('preparing') : t('download', { browser: name })}
        </Button>
        {info.data && !info.data.available ? <p className="text-sm text-danger">{t('notBuilt')}</p> : null}
        {info.error ? <p className="text-sm text-danger">{info.error instanceof ApiError ? info.error.message : String(info.error)}</p> : null}
      </section>

      <section className="flex flex-col gap-3">
        <h3 className="text-lg font-semibold">{t('installTitle', { browser: name })}</h3>
        <ol className="list-decimal space-y-1.5 pl-5 text-sm">
          {browser === 'chrome' ? (
            <>
              <li>{t('install1')}</li>
              <li>{t('install2')}</li>
              <li>{t('install3')}</li>
              <li>{t('install4')}</li>
            </>
          ) : signed ? (
            <>
              <li>{t('firefoxSigned1')}</li>
              <li>{t('firefoxSigned2')}</li>
            </>
          ) : (
            <>
              <li>{t('firefoxUnsigned1')}</li>
              <li>{t('firefoxUnsigned2')}</li>
              <li>{t('firefoxUnsigned3')}</li>
            </>
          )}
          <li>
            {t('install5')}{' '}
            <Link className="font-medium text-cyc-strong underline" href={EXTENSION_CONNECT_PATH}>
              {t('connectLink')}
            </Link>
          </li>
          <li>{browser === 'chrome' ? t('install6') : t('firefox6')}</li>
        </ol>
        {browser === 'firefox' && info.data?.available && !signed ? (
          <p className="rounded-[var(--radius-panel)] bg-danger/10 p-4 text-sm">{t('firefoxUnsignedNote')}</p>
        ) : null}
        <p className="rounded-[var(--radius-panel)] bg-softbox/20 p-4 text-sm">{t('warning')}</p>
      </section>

      <ConnectedBrowsers />
    </div>
  );
}

function ConnectedBrowsers() {
  const t = useTranslations('postScheduler.setup');
  const format = useFormatter();
  const queryClient = useQueryClient();
  const tokens = useQuery({ queryKey: TOKENS_KEY, queryFn: () => apiFetch<ExtensionTokenDto[]>(EXTENSION_TOKENS_API) });
  const revoke = useMutation({
    mutationFn: (id: string) => apiFetch<void>(`${EXTENSION_TOKENS_API}/${id}`, { method: 'DELETE' }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: TOKENS_KEY }),
  });
  const list = tokens.data ?? [];
  return (
    <section className="flex flex-col gap-3">
      <h3 className="text-lg font-semibold">{t('connectedTitle')}</h3>
      {tokens.isSuccess && list.length === 0 ? <p className="text-sm text-ink-muted">{t('noneConnected')}</p> : null}
      <ul className="flex flex-col gap-2">
        {list.map((token) => (
          <li key={token.id} className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-panel)] bg-surface p-3 ring-1 ring-line">
            <div className="flex flex-col">
              <span className="font-medium">{token.name}</span>
              <span className="text-xs text-ink-muted">
                {t('connectedAt', { date: format.dateTime(new Date(token.createdAt), { dateStyle: 'medium' }) })}
                {' · '}
                {token.lastUsedAt ? t('lastUsed', { date: format.relativeTime(new Date(token.lastUsedAt)) }) : t('neverUsed')}
              </span>
            </div>
            <Button variant="secondary" size="sm" disabled={revoke.isPending} onClick={() => revoke.mutate(token.id)}>
              {t('revoke')}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
