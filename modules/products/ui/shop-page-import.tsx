'use client';

import { CheckCircle2, ChevronDown, ImagePlus, Link2, Loader2, Sparkles, Store, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState } from 'react';
import { ApiError, Button, FormError, TextAreaField, TextField, apiFetch, cn, uploadToSignedUrl } from '@ellie/ui';
import {
  ALLOWED_IMAGE_TYPES,
  MAX_IMAGE_BYTES,
  MAX_PAGE_SCREENSHOTS,
  MAX_PAGE_TEXT,
  PRODUCTS_API,
  ReadProductDetailsInput,
  hasTikTokLink,
  onlyLinks,
  type ProductDetailsDraftDto,
} from '../contracts';
import { SHOP_CONNECTIONS_API, type ConnectRedirectDto, type ShopConnectionsDto } from '@ellie/mod-shop-connections/contracts';
import { requestUploadTicket } from './use-products';

interface Shot {
  id: string;
  file: File;
  previewUrl: string;
}

/**
 * "Fill in from TikTok Shop": the seller pastes a TikTok Shop link and/or, for any shop, the page
 * text or screenshots. With their own TikTok Shop connected, a link gives the exact standard price
 * and all photos; without it TikTok's link preview gives the name and one photo. A text model reads
 * everything and the form is pre-filled. Screenshots are only read, never saved as product photos.
 */
export function ShopPageImport({
  defaultOpen,
  onRead,
}: {
  defaultOpen: boolean;
  /** Fills the form; answers how many listing photos were added to the photos. */
  onRead: (draft: ProductDetailsDraftDto) => number;
}) {
  const t = useTranslations('products.import');
  const panelId = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(defaultOpen);
  const [link, setLink] = useState('');
  const [showPage, setShowPage] = useState(false);
  const [text, setText] = useState('');
  const [shots, setShots] = useState<Shot[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filled, setFilled] = useState<{ fields: string[]; notice: string | null } | null>(null);

  // Free the preview URLs when screenshots go away.
  const shotsRef = useRef(shots);
  shotsRef.current = shots;
  useEffect(() => () => shotsRef.current.forEach((s) => URL.revokeObjectURL(s.previewUrl)), []);

  const addFiles = (files: FileList | null) => {
    setError(null);
    const next = [...shots];
    for (const file of Array.from(files ?? [])) {
      if (!(ALLOWED_IMAGE_TYPES as readonly string[]).includes(file.type)) {
        setError(t('wrongType', { name: file.name }));
        continue;
      }
      if (file.size > MAX_IMAGE_BYTES) {
        setError(t('tooLarge', { name: file.name }));
        continue;
      }
      if (next.length >= MAX_PAGE_SCREENSHOTS) {
        setError(t('tooMany', { max: MAX_PAGE_SCREENSHOTS }));
        break;
      }
      next.push({ id: crypto.randomUUID(), file, previewUrl: URL.createObjectURL(file) });
    }
    setShots(next);
  };

  const removeShot = (id: string) => {
    const shot = shots.find((s) => s.id === id);
    if (shot) URL.revokeObjectURL(shot.previewUrl);
    setShots(shots.filter((s) => s.id !== id));
  };

  const read = async () => {
    setError(null);
    setFilled(null);
    const check = ReadProductDetailsInput.safeParse({ link, text, screenshots: shots.map((s) => s.id) });
    if (!check.success) return setError(check.error.issues[0]?.message ?? t('failed'));
    setBusy(true);
    try {
      const screenshots = await Promise.all(
        shots.map(async (shot) => {
          const ticket = await requestUploadTicket(shot.file);
          await uploadToSignedUrl(ticket, shot.file);
          return ticket.uploadKey;
        }),
      );
      const draft = await apiFetch<ProductDetailsDraftDto>(`${PRODUCTS_API}/read-details`, {
        method: 'POST',
        json: { link, text, screenshots },
      });
      const found = (['name', 'brand', 'description', 'priceCents'] as const).filter((key) => draft[key] !== null);
      if (found.length === 0 && draft.photos.length === 0) return setError(t('nothingFound'));
      const photosAdded = onRead(draft);
      setFilled({
        fields: [
          ...found.map((key) => t(`fields.${key}`)),
          ...(photosAdded > 0 ? [t('fields.photos', { count: photosAdded })] : []),
        ],
        notice: draft.shopNotice ? t(`shopNotice.${draft.shopNotice}`) : draft.source === 'link' && draft.priceCents === null ? t('noPrice') : null,
      });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('failed'));
    } finally {
      setBusy(false);
    }
  };

  const linkOnly = shots.length === 0 && onlyLinks(text) && !hasTikTokLink(text);
  const badLink = link.trim() !== '' && !hasTikTokLink(link);
  const empty = link.trim() === '' && text.trim() === '' && shots.length === 0;

  return (
    <section className="rounded-[var(--radius-card,1rem)] bg-surface ring-1 ring-line">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-3 px-5 py-4 text-left"
      >
        <Link2 aria-hidden className="size-5 shrink-0 text-cyc" />
        <span className="flex flex-1 flex-col">
          <span className="font-medium">{t('title')}</span>
          <span className="text-sm text-ink-muted">{t('subtitle')}</span>
        </span>
        <ChevronDown aria-hidden className={cn('size-5 shrink-0 text-ink-muted transition-transform', open && 'rotate-180')} />
      </button>

      {open ? (
        <div id={panelId} className="flex flex-col gap-4 border-t border-line px-5 pt-4 pb-5">
          <ShopConnection />
          <TextField
            label={t('linkLabel')}
            type="url"
            inputMode="url"
            placeholder={t('linkPlaceholder')}
            hint={badLink ? undefined : t('linkHint')}
            error={badLink ? t('badLink') : undefined}
            value={link}
            onChange={(e) => setLink(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                if (!busy && !empty) void read();
              }
            }}
          />

          <button
            type="button"
            aria-expanded={showPage}
            onClick={() => setShowPage(!showPage)}
            className="inline-flex items-center gap-1.5 self-start text-sm font-medium text-ink-muted hover:text-ink"
          >
            <ChevronDown aria-hidden className={cn('size-4 transition-transform', showPage && 'rotate-180')} />
            {t('pageToggle')}
          </button>

          {showPage ? (
            <div className="flex flex-col gap-4 border-l-2 border-line pl-4">
              <TextAreaField
                label={t('textLabel')}
                labelNote={t('optional')}
                hint={linkOnly ? undefined : t('textHint')}
                error={linkOnly ? t('linkOnly') : undefined}
                placeholder={t('textPlaceholder')}
                maxLength={MAX_PAGE_TEXT}
                value={text}
                onChange={(e) => setText(e.target.value)}
              />

              <div className="flex flex-col gap-2">
                <span className="text-sm font-medium">
                  {t('screenshotsLabel')}
                  <span className="ml-2 font-normal text-ink-muted">{t('optional')}</span>
                </span>
                <div className="flex flex-wrap gap-3">
                  {shots.map((shot) => (
                    <div key={shot.id} className="relative h-28 w-20 overflow-hidden rounded-lg bg-backdrop ring-1 ring-line">
                      <img src={shot.previewUrl} alt={shot.file.name} className="size-full object-cover object-top" />
                      <button
                        type="button"
                        onClick={() => removeShot(shot.id)}
                        aria-label={t('removeScreenshot', { name: shot.file.name })}
                        className="absolute top-1 right-1 rounded-full bg-ink/70 p-1 text-white hover:bg-ink"
                      >
                        <X aria-hidden className="size-3" />
                      </button>
                    </div>
                  ))}
                  {shots.length < MAX_PAGE_SCREENSHOTS ? (
                    <button
                      type="button"
                      onClick={() => fileInput.current?.click()}
                      className="flex h-28 w-20 flex-col items-center justify-center gap-1 rounded-lg text-xs text-ink-muted ring-1 ring-line ring-dashed hover:bg-backdrop hover:text-ink"
                    >
                      <ImagePlus aria-hidden className="size-5" />
                      {t('addScreenshot')}
                    </button>
                  ) : null}
                </div>
                <input
                  ref={fileInput}
                  type="file"
                  accept={ALLOWED_IMAGE_TYPES.join(',')}
                  multiple
                  hidden
                  onChange={(e) => {
                    addFiles(e.target.files);
                    e.target.value = '';
                  }}
                />
                <p className="text-sm text-ink-muted">{t('screenshotsHint')}</p>
              </div>
            </div>
          ) : null}

          <FormError message={error} />
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" onClick={read} disabled={busy || empty || badLink}>
              {busy ? <Loader2 aria-hidden className="size-4 animate-spin" /> : <Sparkles aria-hidden className="size-4" />}
              {busy ? t('reading') : t('read')}
            </Button>
            {filled ? (
              <p role="status" className="text-sm text-cyc">
                {t('filled', { fields: filled.fields.join(', ') })}
                {filled.notice ? <span className="block text-ink-muted">{filled.notice}</span> : null}
              </p>
            ) : null}
          </div>
        </div>
      ) : null}
    </section>
  );
}

const CONNECTIONS_KEY = ['shop-connections'] as const;

/**
 * The seller's TikTok Shop connection: with it, a link to one of their own products gives the exact
 * standard price and all photos. TikTok's consent screen comes back to this page with ?shop=….
 */
function ShopConnection() {
  const t = useTranslations('products.import.shop');
  const queryClient = useQueryClient();
  const [result, setResult] = useState<string | null>(null);
  const overview = useQuery({
    queryKey: CONNECTIONS_KEY,
    queryFn: () => apiFetch<ShopConnectionsDto>(SHOP_CONNECTIONS_API),
    staleTime: 60_000,
  });
  const connect = useMutation({
    mutationFn: () =>
      apiFetch<ConnectRedirectDto>(`${SHOP_CONNECTIONS_API}/tiktok-shop/connect`, {
        method: 'POST',
        json: { returnTo: window.location.pathname },
      }),
    onSuccess: ({ url }) => window.location.assign(url),
  });
  const disconnect = useMutation({
    mutationFn: () => apiFetch<void>(`${SHOP_CONNECTIONS_API}/tiktok-shop`, { method: 'DELETE' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: CONNECTIONS_KEY }),
  });

  // Coming back from TikTok's consent screen: show the outcome once and clean up the URL.
  useEffect(() => {
    const url = new URL(window.location.href);
    const outcome = url.searchParams.get('shop');
    if (!outcome) return;
    if (['connected', 'cancelled', 'no-shop', 'failed'].includes(outcome)) setResult(outcome);
    url.searchParams.delete('shop');
    window.history.replaceState(null, '', url.pathname + url.search + url.hash);
  }, []);

  const shop = overview.data?.tiktokShop;
  if (!shop?.available) return null;
  const connection = shop.connection;
  const failed = connect.isError || disconnect.isError;

  return (
    <div className="flex flex-col gap-2 rounded-lg bg-backdrop px-4 py-3">
      <div className="flex flex-wrap items-center gap-3">
        {connection && !connection.needsReconnect ? (
          <CheckCircle2 aria-hidden className="size-5 shrink-0 text-cyc" />
        ) : (
          <Store aria-hidden className="size-5 shrink-0 text-ink-muted" />
        )}
        <p className="flex-1 text-sm">
          {connection ? (
            <>
              <span className="font-medium">{t('connected', { shop: connection.shopName })}</span>
              <span className="block text-ink-muted">{connection.needsReconnect ? t('expired') : t('connectedHint')}</span>
            </>
          ) : (
            <>
              <span className="font-medium">{t('connectTitle')}</span>
              <span className="block text-ink-muted">{t('connectHint')}</span>
            </>
          )}
          {shop.demo ? <span className="block text-xs text-ink-muted">{t('demo')}</span> : null}
        </p>
        {!connection || connection.needsReconnect ? (
          <Button type="button" variant="secondary" onClick={() => connect.mutate()} disabled={connect.isPending}>
            {connect.isPending ? <Loader2 aria-hidden className="size-4 animate-spin" /> : null}
            {connection ? t('reconnect') : t('connect')}
          </Button>
        ) : (
          <Button type="button" variant="ghost" onClick={() => disconnect.mutate()} disabled={disconnect.isPending}>
            {t('disconnect')}
          </Button>
        )}
      </div>
      {result ? (
        <p role="status" className={cn('text-sm', result === 'connected' ? 'text-cyc' : 'text-ink-muted')}>
          {t(`result.${result as 'connected' | 'cancelled' | 'no-shop' | 'failed'}`)}
        </p>
      ) : null}
      {failed ? <FormError message={t('actionFailed')} /> : null}
    </div>
  );
}
