'use client';

import { ChevronDown, ImagePlus, Loader2, Sparkles, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState } from 'react';
import { ApiError, Button, FormError, TextAreaField, apiFetch, cn, uploadToSignedUrl } from '@ellie/ui';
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
import { requestUploadTicket } from './use-products';

interface Shot {
  id: string;
  file: File;
  previewUrl: string;
}

/**
 * "Fill in from a shop page": the seller pastes the text of a product page (TikTok Shop, Bol,
 * their own shop) and/or adds screenshots; a text model reads name, brand, description and price
 * and the form is pre-filled. Screenshots are only read, never saved as product photos.
 */
export function ShopPageImport({
  defaultOpen,
  onRead,
}: {
  defaultOpen: boolean;
  /** Fills the form; answers whether the listing photo was added to the photos. */
  onRead: (draft: ProductDetailsDraftDto) => boolean;
}) {
  const t = useTranslations('products.import');
  const panelId = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(defaultOpen);
  const [text, setText] = useState('');
  const [shots, setShots] = useState<Shot[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filled, setFilled] = useState<{ fields: string[]; noPrice: boolean } | null>(null);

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
    const check = ReadProductDetailsInput.safeParse({ text, screenshots: shots.map((s) => s.id) });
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
        json: { text, screenshots },
      });
      const found = (['name', 'brand', 'description', 'priceCents'] as const).filter((key) => draft[key] !== null);
      if (found.length === 0 && !draft.photo) return setError(t('nothingFound'));
      const photoAdded = onRead(draft);
      setFilled({
        fields: [...found, ...(photoAdded ? (['photo'] as const) : [])].map((key) => t(`fields.${key}`)),
        noPrice: draft.fromLink && draft.priceCents === null,
      });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('failed'));
    } finally {
      setBusy(false);
    }
  };

  const linkOnly = shots.length === 0 && onlyLinks(text) && !hasTikTokLink(text);

  return (
    <section className="rounded-[var(--radius-card,1rem)] bg-surface ring-1 ring-line">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-3 px-5 py-4 text-left"
      >
        <Sparkles aria-hidden className="size-5 shrink-0 text-cyc" />
        <span className="flex flex-1 flex-col">
          <span className="font-medium">{t('title')}</span>
          <span className="text-sm text-ink-muted">{t('subtitle')}</span>
        </span>
        <ChevronDown aria-hidden className={cn('size-5 shrink-0 text-ink-muted transition-transform', open && 'rotate-180')} />
      </button>

      {open ? (
        <div id={panelId} className="flex flex-col gap-4 border-t border-line px-5 pt-4 pb-5">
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

          <FormError message={error} />
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" variant="secondary" onClick={read} disabled={busy || (text.trim() === '' && shots.length === 0)}>
              {busy ? <Loader2 aria-hidden className="size-4 animate-spin" /> : <Sparkles aria-hidden className="size-4" />}
              {busy ? t('reading') : t('read')}
            </Button>
            {filled ? (
              <p role="status" className="text-sm text-cyc">
                {t('filled', { fields: filled.fields.join(', ') })}
                {filled.noPrice ? <span className="block text-ink-muted">{t('noPrice')}</span> : null}
              </p>
            ) : null}
          </div>
        </div>
      ) : null}
    </section>
  );
}
