'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, ChevronDown, Download, Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { ApiError, Button, FormError, apiFetch } from '@ellie/ui';
import {
  PRODUCTS_API,
  priceInputValue,
  type ImportConflictDto,
  type ImportField,
  type ShopImportDto,
  type ShopImportOverviewDto,
} from '../contracts';
import { ShopConnection, useShopConnections } from './shop-connection';
import { productKeys } from './use-products';

const importKey = [...productKeys.all, 'shop-import'] as const;
const running = (status: ShopImportDto['status'] | undefined) => status === 'queued' || status === 'running';

/**
 * "Import from my TikTok Shop": every live product of the seller's connected shop into the
 * library (worker job). Two clicks to start, live counts while it runs, and the products whose
 * fields the seller edited in Ellie listed so they choose per field: keep theirs or take the shop's.
 */
export function ShopImportPanel() {
  const t = useTranslations('products.shopImport');
  const queryClient = useQueryClient();
  const connections = useShopConnections();
  const [confirming, setConfirming] = useState(false);

  const latest = useQuery({
    queryKey: importKey,
    queryFn: () => apiFetch<ShopImportOverviewDto>(`${PRODUCTS_API}/shop-import`),
    refetchInterval: (query) => (running(query.state.data?.latest?.status) ? 2000 : false),
  });
  const current = latest.data?.latest ?? null;

  const start = useMutation({
    mutationFn: () => apiFetch<ShopImportDto>(`${PRODUCTS_API}/shop-import`, { method: 'POST' }),
    onSuccess: (dto) => {
      setConfirming(false);
      queryClient.setQueryData<ShopImportOverviewDto>(importKey, { latest: dto });
    },
  });

  // New products appear in the library as the import goes, and once more when it ends.
  const counted = current ? current.created + current.updated : 0;
  const lastCounted = useRef(counted);
  const lastStatus = useRef(current?.status);
  useEffect(() => {
    if (counted !== lastCounted.current || (lastStatus.current && lastStatus.current !== current?.status)) {
      void queryClient.invalidateQueries({ queryKey: productKeys.list() });
    }
    lastCounted.current = counted;
    lastStatus.current = current?.status;
  }, [counted, current?.status, queryClient]);

  const shop = connections.data?.tiktokShop;
  if (!shop?.available) return null;
  const connected = shop.connection !== null && !shop.connection.needsReconnect;
  const busy = running(current?.status);
  // Folded to one line unless something needs the seller: a running or failed import, choices
  // to make, a lost connection, or the outcome of TikTok's consent screen (?shop=… in the URL).
  const attention =
    busy ||
    confirming ||
    Boolean(current && (current.conflicts.length > 0 || current.status === 'failed')) ||
    Boolean(shop.connection?.needsReconnect) ||
    (typeof window !== 'undefined' && new URL(window.location.href).searchParams.has('shop'));

  return (
    <details open={attention} className="group rounded-[var(--radius-panel)] border border-line bg-surface">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-3.5 [&::-webkit-details-marker]:hidden">
        <span id="shop-import-title" className="text-[0.9375rem] font-semibold">
          {t('title')}
        </span>
        <ChevronDown aria-hidden className="size-4 shrink-0 text-ink-muted transition-transform group-open:rotate-180" />
      </summary>
      <section aria-labelledby="shop-import-title" className="flex flex-col gap-4 px-5 pb-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <p className="max-w-xl text-sm text-ink-muted">{connected ? t('intro', { shop: shop.connection!.shopName }) : t('introConnect')}</p>
        {connected && !confirming ? (
          <Button type="button" variant="secondary" disabled={busy || start.isPending} onClick={() => setConfirming(true)}>
            {busy ? <Loader2 aria-hidden className="size-4 animate-spin" /> : <Download aria-hidden className="size-4" />}
            {busy ? t('running') : t('start')}
          </Button>
        ) : null}
      </div>

      {/* Always mounted: it also shows the outcome when TikTok's consent screen sends the seller back here. */}
      <ShopConnection hints={{ connect: t('connectHint'), connected: t('connectedHint') }} />

      {connected && confirming ? (
        <div role="group" aria-label={t('confirmTitle')} className="flex flex-col gap-3 rounded-lg bg-backdrop px-4 py-3">
          <p className="text-sm">{t('confirm', { shop: shop.connection!.shopName })}</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={() => start.mutate()} disabled={start.isPending}>
              {start.isPending ? <Loader2 aria-hidden className="size-4 animate-spin" /> : null}
              {t('confirmStart')}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setConfirming(false)} disabled={start.isPending}>
              {t('cancel')}
            </Button>
          </div>
        </div>
      ) : null}
      {start.isError ? <FormError message={start.error instanceof ApiError && start.error.status === 409 ? t('alreadyRunning') : t('startFailed')} /> : null}

      {current ? <ImportStatus dto={current} /> : null}
      {current && current.conflicts.length > 0 ? <ConflictList dto={current} /> : null}
      </section>
    </details>
  );
}

function ImportStatus({ dto }: { dto: ShopImportDto }) {
  const t = useTranslations('products.shopImport');
  const counts = t('counts', { created: dto.created, updated: dto.updated, unchanged: dto.unchanged, failed: dto.failed });
  if (running(dto.status)) {
    return (
      <p role="status" className="flex items-center gap-2 text-sm text-ink-muted">
        <Loader2 aria-hidden className="size-4 animate-spin" />
        {dto.status === 'queued' ? t('queued') : t('progress', { counts })}
      </p>
    );
  }
  if (dto.status === 'failed') {
    return (
      <p role="alert" className="flex items-start gap-2 text-sm text-danger">
        <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0" />
        {t(`error.${dto.error ?? 'unavailable'}`)} {dto.created + dto.updated + dto.unchanged > 0 ? t('partly', { counts }) : null}
      </p>
    );
  }
  return (
    <p role="status" className="flex items-start gap-2 text-sm">
      <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-cyc" />
      {t('done', { counts })}
    </p>
  );
}

function ConflictList({ dto }: { dto: ShopImportDto }) {
  const t = useTranslations('products.shopImport.conflicts');
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h3 className="font-medium">{t('title', { count: dto.conflicts.length })}</h3>
        <p className="text-sm text-ink-muted">{t('intro')}</p>
      </div>
      <ul className="flex flex-col gap-3">
        {dto.conflicts.map((conflict) => (
          <li key={conflict.productId}>
            <ConflictCard importId={dto.id} conflict={conflict} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function ConflictCard({ importId, conflict }: { importId: string; conflict: ImportConflictDto }) {
  const t = useTranslations('products.shopImport.conflicts');
  const queryClient = useQueryClient();
  const [useShop, setUseShop] = useState<ImportField[]>([]);
  const resolve = useMutation({
    mutationFn: () =>
      apiFetch<ShopImportDto>(`${PRODUCTS_API}/shop-import/${importId}/resolve`, {
        method: 'POST',
        json: { productId: conflict.productId, useShop },
      }),
    onSuccess: (dto) => {
      queryClient.setQueryData<ShopImportOverviewDto>(importKey, { latest: dto });
      void queryClient.invalidateQueries({ queryKey: productKeys.list() });
      void queryClient.invalidateQueries({ queryKey: productKeys.detail(conflict.productId) });
    },
  });
  const toggle = (field: ImportField) => setUseShop((list) => (list.includes(field) ? list.filter((f) => f !== field) : [...list, field]));

  return (
    <fieldset className="flex flex-col gap-3 rounded-lg bg-backdrop px-4 py-3">
      <legend className="sr-only">{conflict.productName}</legend>
      <span aria-hidden className="font-medium">
        {conflict.productName}
      </span>
      <div className="flex flex-col gap-2">
        {conflict.fields.map((f) => (
          <label key={f.field} className="grid cursor-pointer grid-cols-[auto_1fr] items-start gap-x-3 gap-y-1 text-sm">
            <input type="checkbox" className="mt-1" checked={useShop.includes(f.field)} onChange={() => toggle(f.field)} />
            <span className="flex flex-col gap-0.5">
              <span className="font-medium">{t('useShop', { field: t(`field.${f.field}`) })}</span>
              <span className="text-ink-muted">
                {t('mine')}: {show(f.field, f.current, t)}
              </span>
              <span className="text-ink-muted">
                {t('shop')}: {show(f.field, f.shop, t)}
              </span>
            </span>
          </label>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="secondary" onClick={() => resolve.mutate()} disabled={resolve.isPending}>
          {resolve.isPending ? <Loader2 aria-hidden className="size-4 animate-spin" /> : null}
          {useShop.length === 0 ? t('keepAll') : t('apply', { count: useShop.length })}
        </Button>
        {resolve.isError ? <FormError message={resolve.error instanceof ApiError ? resolve.error.message : t('failed')} /> : null}
      </div>
    </fieldset>
  );
}

function show(field: ImportField, value: string | number | null, t: ReturnType<typeof useTranslations>): string {
  if (value === null || value === '') return t('empty');
  if (field === 'priceCents' && typeof value === 'number') return `€ ${priceInputValue(value)}`;
  if (field === 'images' && typeof value === 'number') return t('photos', { count: value });
  const text = String(value);
  return text.length > 160 ? `${text.slice(0, 159)}…` : text;
}
