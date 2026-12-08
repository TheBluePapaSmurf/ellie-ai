'use client';

import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useFormatter, useTranslations } from 'next-intl';
import { EXTENSION_TOKENS_API, type ExtensionTokenDto } from '@ellie/mod-auth/contracts';
import { ApiError, Button, apiFetch } from '@ellie/ui';
import { EXTENSION_DOWNLOAD_API, EXTENSION_CONNECT_PATH, type ExtensionDownloadDto } from '../contracts';

const TOKENS_KEY = ['extension', 'tokens'] as const;

/** Asks for a short-lived signed link to this environment's zip and starts the download. */
export function useExtensionDownload() {
  const download = useMutation({ mutationFn: () => apiFetch<ExtensionDownloadDto>(EXTENSION_DOWNLOAD_API) });
  async function start() {
    const result = await download.mutateAsync();
    if (result.available) window.location.href = result.url;
  }
  return { download, start };
}

/** The extension page (/extension and Admin → Extension): download the zip, install steps, connected browsers. */
export function ExtensionSetup() {
  const t = useTranslations('postScheduler.setup');
  const { download, start: onDownload } = useExtensionDownload();

  return (
    <div className="flex max-w-3xl flex-col gap-8">
      <section className="flex flex-col gap-3">
        <h2 className="font-display text-2xl font-semibold">{t('title')}</h2>
        <p className="text-ink-muted">{t('intro')}</p>
        <Button className="self-start" onClick={() => void onDownload()} disabled={download.isPending}>
          {download.isPending ? t('preparing') : t('download')}
        </Button>
        {download.data && !download.data.available ? <p className="text-sm text-danger">{t('notBuilt')}</p> : null}
        {download.error ? <p className="text-sm text-danger">{download.error instanceof ApiError ? download.error.message : String(download.error)}</p> : null}
      </section>

      <section className="flex flex-col gap-3">
        <h3 className="text-lg font-semibold">{t('installTitle')}</h3>
        <ol className="list-decimal space-y-1.5 pl-5 text-sm">
          <li>{t('install1')}</li>
          <li>{t('install2')}</li>
          <li>{t('install3')}</li>
          <li>{t('install4')}</li>
          <li>
            {t('install5')}{' '}
            <Link className="font-medium text-cyc-strong underline" href={EXTENSION_CONNECT_PATH}>
              {t('connectLink')}
            </Link>
          </li>
          <li>{t('install6')}</li>
        </ol>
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
