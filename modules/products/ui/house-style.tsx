'use client';

import { Loader2, RotateCcw, Sparkles } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { readableOn } from '@ellie/core';
import { ApiError, Button, FormError, TextField, cn } from '@ellie/ui';
import { BrandStyleInput, type BrandStyle, type ProductDetailDto } from '../contracts';
import { useDetectBrandStyle, useSaveProduct } from './use-products';

const ROLES = ['primary', 'secondary', 'accent', 'text', 'background'] as const;
type Draft = Omit<BrandStyle, 'source'>;

const toDraft = ({ source: _source, ...style }: BrandStyle): Draft => style;

/**
 * The product's house style: detected from its photos the first time the page opens, editable
 * afterwards. A saved edit is the user's: detection never replaces it without asking.
 */
export function HouseStyle({ product }: { product: ProductDetailDto }) {
  const t = useTranslations('products.houseStyle');
  const detect = useDetectBrandStyle(product.id);
  const save = useSaveProduct(product.id);
  const [draft, setDraft] = useState<Draft | null>(
    product.brandStyle ? toDraft(product.brandStyle) : null,
  );
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const autoStarted = useRef(false);

  // Fresh detection results (or another tab's edit) replace the form.
  useEffect(
    () => setDraft(product.brandStyle ? toDraft(product.brandStyle) : null),
    [product.brandStyle],
  );

  const runDetect = (force = false) => {
    setError(null);
    setSaved(false);
    setConfirmReplace(false);
    detect.mutate(force, {
      onError: (e) => setError(e instanceof ApiError ? e.message : String(e)),
    });
  };

  // First visit without a style: detect it right away.
  useEffect(() => {
    if (product.brandStyle || autoStarted.current) return;
    autoStarted.current = true;
    runDetect();
  }, [product.brandStyle]);

  const onSave = async () => {
    setError(null);
    const parsed = BrandStyleInput.safeParse(draft);
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? t('invalid'));
    try {
      await save.mutateAsync({ brandStyle: parsed.data });
      setSaved(true);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    }
  };

  return (
    <section
      id="house-style"
      aria-labelledby="house-style-title"
      className="flex scroll-mt-24 flex-col gap-5 border-t border-line pt-8"
    >
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex max-w-xl flex-col gap-1">
          <h2 id="house-style-title" className="font-display text-xl font-semibold">
            {t('title')}
          </h2>
          <p className="text-sm text-ink-muted">{t('intro')}</p>
        </div>
        {product.brandStyle ? (
          <span
            className={cn(
              'rounded-full px-2.5 py-1 text-xs font-medium',
              product.brandStyle.source === 'edited'
                ? 'bg-cyc-soft text-ink'
                : 'bg-backdrop text-ink-muted',
            )}
          >
            {t(product.brandStyle.source === 'edited' ? 'edited' : 'detected')}
          </span>
        ) : null}
      </header>

      {detect.isPending ? (
        <p role="status" className="flex items-center gap-2 text-sm text-ink-muted">
          <Loader2 aria-hidden className="size-4 animate-spin text-cyc" />
          {t('detecting')}
        </p>
      ) : null}

      {draft ? (
        <div className="flex flex-col gap-5">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {ROLES.map((role) => (
              <label key={role} className="flex flex-col gap-1.5">
                <span className="text-xs font-semibold text-ink-muted">{t(`roles.${role}`)}</span>
                <span className="flex items-center gap-2 rounded-[var(--radius-control)] p-1.5 ring-1 ring-line">
                  <input
                    type="color"
                    aria-label={t('pick', { role: t(`roles.${role}`) })}
                    value={draft.palette[role]}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        palette: { ...draft.palette, [role]: e.target.value.toUpperCase() },
                      })
                    }
                    className="size-8 shrink-0 cursor-pointer rounded border-0 bg-transparent p-0"
                  />
                  <input
                    aria-label={t('hex', { role: t(`roles.${role}`) })}
                    value={draft.palette[role]}
                    maxLength={7}
                    onChange={(e) =>
                      setDraft({ ...draft, palette: { ...draft.palette, [role]: e.target.value } })
                    }
                    className="min-w-0 flex-1 bg-transparent font-mono text-xs uppercase focus:outline-none"
                  />
                </span>
              </label>
            ))}
          </div>
          <Preview draft={draft} />
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              label={t('headlineType')}
              hint={t('typeHint')}
              maxLength={80}
              value={draft.typography.headline}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  typography: { ...draft.typography, headline: e.target.value },
                })
              }
            />
            <TextField
              label={t('bodyType')}
              maxLength={80}
              value={draft.typography.body}
              onChange={(e) =>
                setDraft({ ...draft, typography: { ...draft.typography, body: e.target.value } })
              }
            />
            <TextField
              label={t('graphicStyle')}
              hint={t('graphicHint')}
              maxLength={200}
              value={draft.graphicStyle}
              onChange={(e) => setDraft({ ...draft, graphicStyle: e.target.value })}
            />
            <TextField
              label={t('mood')}
              hint={t('moodHint')}
              maxLength={120}
              value={draft.mood}
              onChange={(e) => setDraft({ ...draft, mood: e.target.value })}
            />
          </div>
        </div>
      ) : null}

      <FormError message={error} />
      <div className="flex flex-wrap items-center gap-3">
        {draft ? (
          <Button
            type="button"
            onClick={() => void onSave()}
            disabled={save.isPending || detect.isPending}
          >
            {save.isPending ? t('saving') : t('save')}
          </Button>
        ) : null}
        {confirmReplace ? (
          <>
            <span className="text-sm">{t('confirmReplace')}</span>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setConfirmReplace(false)}
            >
              {t('keep')}
            </Button>
            <Button type="button" size="sm" onClick={() => runDetect(true)}>
              {t('replace')}
            </Button>
          </>
        ) : (
          <Button
            type="button"
            variant="secondary"
            disabled={detect.isPending}
            onClick={() =>
              product.brandStyle?.source === 'edited'
                ? setConfirmReplace(true)
                : runDetect(Boolean(product.brandStyle))
            }
          >
            {product.brandStyle ? (
              <RotateCcw aria-hidden className="size-4" />
            ) : (
              <Sparkles aria-hidden className="size-4" />
            )}
            {product.brandStyle ? t('detectAgain') : t('detect')}
          </Button>
        )}
        {saved ? (
          <span role="status" className="text-sm text-cyc">
            {t('saved')}
          </span>
        ) : null}
      </div>
    </section>
  );
}

/** A small sample in the brand's colours, so changes are visible before saving. */
function Preview({ draft }: { draft: Draft }) {
  const t = useTranslations('products.houseStyle');
  const p = draft.palette;
  const valid = (hex: string) => /^#[0-9a-fA-F]{6}$/.test(hex);
  if (!ROLES.every((role) => valid(p[role]))) return null;
  return (
    <div
      aria-hidden
      className="flex flex-wrap items-center gap-3 rounded-[var(--radius-panel)] p-4"
      style={{ background: p.background }}
    >
      <span className="font-display text-lg font-semibold" style={{ color: p.text }}>
        {t('sampleHeadline')}
      </span>
      <span
        className="rounded-full px-3 py-1 text-sm font-semibold"
        style={{ background: p.accent, color: readableOn(p.accent) }}
      >
        €24,99
      </span>
      <span
        className="rounded-full px-4 py-1.5 text-sm font-semibold"
        style={{ background: p.primary, color: readableOn(p.primary) }}
      >
        {t('sampleCta')}
      </span>
      <span className="size-5 rounded-full" style={{ background: p.secondary }} />
    </div>
  );
}
