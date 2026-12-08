'use client';

import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { Button } from '@ellie/ui';
import { OFFER_ERRORS, formatOffer, type Offer } from '@ellie/mod-prompt-engine/contracts';

/** What the plugged-in deal editor reports: the offer (null = none), or why it can't be used yet. */
export interface OfferDraft {
  offer: Offer | null;
  problem: string | null;
}

/** Plugged in by the page (the Studio's deal editor lives in another module). Starts empty. */
export type RenderDealEditor = (productId: string | null, onChange: (draft: OfferDraft) => void) => ReactNode;

/**
 * The product's standing offer. A saved offer is shown as the exact words it puts on images, with
 * Change (a fresh deal editor) and Remove; without one the deal editor is shown straight away (empty = no offer).
 * Controlled: `value` is what Save will send.
 */
export function ProductOffer({
  productId,
  saved,
  standardPriceCents,
  value,
  onChange,
  error,
  renderDealEditor,
}: {
  productId: string | null;
  /** The offer as stored (null = none). */
  saved: Offer | null;
  /** The standard price as currently typed in the form (null = none). */
  standardPriceCents: number | null;
  value: OfferDraft;
  onChange: (draft: OfferDraft) => void;
  error?: string;
  renderDealEditor: RenderDealEditor;
}) {
  const t = useTranslations('products.offer');
  const [editing, setEditing] = useState(saved === null);
  // A new key starts the editor afresh after "Change".
  const [editorKey, setEditorKey] = useState(0);

  const shown = editing ? null : value.offer;
  const fits = shown ? formatOffer(shown, standardPriceCents, 'nl') : null;

  return (
    <section aria-labelledby="product-offer-title" className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2 id="product-offer-title" className="font-display text-xl font-semibold">
          {t('title')}
        </h2>
        <p className="text-sm text-ink-muted">{t('intro')}</p>
      </div>

      {editing ? (
        <>
          <div key={editorKey}>{renderDealEditor(productId, onChange)}</div>
          {saved ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="self-start"
              onClick={() => {
                setEditing(false);
                onChange({ offer: saved, problem: null });
              }}
            >
              {t('keep')}
            </Button>
          ) : null}
        </>
      ) : shown ? (
        <div className="flex flex-wrap items-center gap-3 rounded-[var(--radius-control)] bg-surface p-3 ring-1 ring-line ring-inset">
          <p className="font-semibold">{fits?.ok ? offerWords(fits.text) : t('summaryUnpriced')}</p>
          <div className="ml-auto flex gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                setEditing(true);
                setEditorKey((k) => k + 1);
                onChange({ offer: null, problem: null });
              }}
            >
              {t('change')}
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => onChange({ offer: null, problem: null })}>
              {t('remove')}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-ink-muted">{saved ? t('removed') : t('none')}</p>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => {
              setEditing(true);
              setEditorKey((k) => k + 1);
            }}
          >
            {t('add')}
          </Button>
        </div>
      )}

      {error ? (
        <p className="text-sm text-danger">{error}</p>
      ) : fits && !fits.ok ? (
        <p className="text-sm text-danger">{OFFER_ERRORS[fits.reason]}</p>
      ) : null}
    </section>
  );
}

/** "−25% · 1+1 GRATIS · €14,95 (was €19,95)". */
function offerWords(text: { price?: string; wasPrice?: string; deal?: string; bundle?: string; shipping?: string }): string {
  const { deal, bundle, shipping, price, wasPrice } = text;
  return [deal, bundle, shipping, price ? (wasPrice ? `${price} (was ${wasPrice})` : price) : null].filter(Boolean).join(' · ');
}
