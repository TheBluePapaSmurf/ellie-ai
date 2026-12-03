'use client';

import { useQuery } from '@tanstack/react-query';
import { BadgePercent, Ban, Gift, Tag, TrendingDown } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import {
  CarouselLanguage,
  formatOffer,
  formatPrice,
  type Offer,
  type OfferKind,
  type OfferText,
} from '@ellie/mod-prompt-engine/contracts';
import {
  PRODUCTS_API,
  parsePriceInput,
  type ProductDetailDto,
} from '@ellie/mod-products/contracts';
import { PickerField, TextField, apiFetch } from '@ellie/ui';

export type OfferChoice = OfferKind | 'none';

/** The Studio's price/deal state. The offer itself is validated by the Prompt Engine's `Offer` schema on the server. */
export function useOfferState() {
  const [kind, setKind] = useState<OfferChoice>('none');
  const [salePrice, setSalePrice] = useState('');
  const [percent, setPercent] = useState('20');
  const [buy, setBuy] = useState(1);
  const [free, setFree] = useState(1);
  const [language, setLanguage] = useState<CarouselLanguage>('nl');

  /** The offer for the request, or a problem the user has to fix first. */
  const build = (): { offer: Offer | null; problem: 'salePrice' | 'percent' | null } => {
    switch (kind) {
      case 'none':
        return { offer: null, problem: null };
      case 'price':
        return { offer: { kind }, problem: null };
      case 'sale': {
        const cents = parsePriceInput(salePrice);
        return cents && !Number.isNaN(cents)
          ? { offer: { kind, salePriceCents: cents }, problem: null }
          : { offer: null, problem: 'salePrice' };
      }
      case 'percent': {
        const value = Number(percent);
        return Number.isInteger(value) && value >= 5 && value <= 90
          ? { offer: { kind, percent: value }, problem: null }
          : { offer: null, problem: 'percent' };
      }
      case 'bundle':
        return { offer: { kind, buy, free }, problem: null };
    }
  };

  return {
    kind,
    setKind,
    salePrice,
    setSalePrice,
    percent,
    setPercent,
    buy,
    setBuy,
    free,
    setFree,
    language,
    setLanguage,
    build,
  };
}

export type OfferState = ReturnType<typeof useOfferState>;

/**
 * What the Studio knows about the price: one product (its standard price, still loading = undefined)
 * or a bulk batch, where every product uses its own standard price.
 */
export type PriceContext =
  | { mode: 'single'; productId: string | null; standardPriceCents: number | null | undefined }
  | { mode: 'bulk' };

/** The chosen product's standard price (undefined while loading or when none is chosen). */
export function useStandardPrice(productId: string | null): number | null | undefined {
  const product = useQuery({
    queryKey: ['generation', 'product-price', productId],
    queryFn: () => apiFetch<ProductDetailDto>(`${PRODUCTS_API}/${productId}`),
    enabled: Boolean(productId),
    select: (p) => p.priceCents,
  });
  return productId ? product.data : undefined;
}

/** A message that blocks Generate, or null when the offer is complete. */
export function useOfferProblem(state: OfferState, price: PriceContext): string | null {
  const t = useTranslations('generation.studio.offer');
  const { offer, problem } = state.build();
  if (problem) return t(`problems.${problem}`);
  if (!offer || price.mode === 'bulk') {
    return offer?.kind === 'sale' ? t('problems.saleInBulk') : null;
  }
  if (price.standardPriceCents === undefined) return null;
  const result = formatOffer(offer, price.standardPriceCents, state.language);
  return result.ok ? null : t(`problems.${result.reason}`);
}

const ICONS: Record<OfferChoice, typeof Tag> = {
  none: Ban,
  price: Tag,
  sale: TrendingDown,
  percent: BadgePercent,
  bundle: Gift,
};

/**
 * "Price & offer": the user picks what the image says about the price, then fills in only what
 * that choice needs, with a live preview of the exact words that will appear on the image.
 */
export function OfferFields({
  state: s,
  price,
  onChoose,
  hideLanguage = false,
  note,
}: {
  state: OfferState;
  price: PriceContext;
  onChoose: (kind: OfferChoice) => void;
  /** The carousel sets the language for all its copy, the deal wording included. */
  hideLanguage?: boolean;
  /** Extra line under the picker (e.g. "Shown on the last slide"). */
  note?: string;
}) {
  const t = useTranslations('generation.studio.offer');
  const tc = useTranslations('generation.studio');
  const kinds: OfferChoice[] =
    price.mode === 'bulk'
      ? ['none', 'price', 'percent', 'bundle']
      : ['none', 'price', 'sale', 'percent', 'bundle'];
  const standard = price.mode === 'single' ? price.standardPriceCents : undefined;
  const standardText = standard ? formatPrice(standard, s.language) : null;
  const problem = useOfferProblem(s, price);
  const { offer } = s.build();
  const preview =
    offer && price.mode === 'single' && standard !== undefined
      ? formatOffer(offer, standard, s.language)
      : null;

  return (
    <div className="flex flex-col gap-3">
      <PickerField
        label={t('label')}
        closeLabel={tc('close')}
        value={s.kind}
        onChange={(v) => onChoose(v as OfferChoice)}
        hint={
          note && s.kind !== 'none'
            ? `${t(`kinds.${s.kind}.hint`)} ${note}`
            : t(`kinds.${s.kind}.hint`)
        }
        options={kinds.map((kind) => {
          const Icon = ICONS[kind];
          return {
            value: kind,
            title: t(`kinds.${kind}.label`),
            description: t(`kinds.${kind}.hint`),
            icon: <Icon aria-hidden className="size-6" />,
          };
        })}
      />

      {s.kind === 'none' ? null : (
        <div className="-mt-1 flex flex-col gap-3 rounded-[var(--radius-control)] bg-surface p-3 ring-1 ring-line ring-inset">
          {s.kind === 'sale' ? (
            <TextField
              label={t('salePrice')}
              placeholder={t('salePricePlaceholder')}
              inputMode="decimal"
              value={s.salePrice}
              onChange={(e) => s.setSalePrice(e.target.value)}
              hint={
                standardText
                  ? t('salePriceHint', { price: standardText })
                  : t('salePriceHintNoStandard')
              }
            />
          ) : null}

          {s.kind === 'percent' ? (
            <TextField
              label={t('percent')}
              type="number"
              min={5}
              max={90}
              step={1}
              value={s.percent}
              onChange={(e) => s.setPercent(e.target.value)}
              hint={
                price.mode === 'bulk'
                  ? t('percentHintBulk')
                  : standardText
                    ? t('percentHint', { price: standardText })
                    : t('percentHintNoStandard')
              }
            />
          ) : null}

          {s.kind === 'bundle' ? (
            <fieldset className="flex flex-col gap-1.5">
              <legend className="mb-1.5 text-sm font-semibold">{t('bundle')}</legend>
              <div className="flex items-center gap-2 text-sm">
                <NumberSelect label={t('buy')} value={s.buy} onChange={s.setBuy} />
                <span aria-hidden className="font-semibold">
                  +
                </span>
                <NumberSelect label={t('free')} value={s.free} onChange={s.setFree} />
                <span className="text-ink-muted">{t('freeWord')}</span>
              </div>
              <p className="text-xs text-ink-muted">
                {t('bundleHint', { buy: s.buy, free: s.free, total: s.buy + s.free })}
              </p>
            </fieldset>
          ) : null}

          {s.kind === 'price' ? (
            <p className="text-xs text-ink-muted">
              {price.mode === 'bulk'
                ? t('priceHintBulk')
                : standardText
                  ? t('priceHint', { price: standardText })
                  : null}
            </p>
          ) : null}

          {hideLanguage ? null : (
            <label className="flex flex-col gap-1.5 text-sm">
              <span className="font-semibold">{t('language')}</span>
              <select
                value={s.language}
                onChange={(e) => s.setLanguage(e.target.value as CarouselLanguage)}
                className="h-10 rounded-[var(--radius-control)] bg-surface px-3 ring-1 ring-line ring-inset"
              >
                {CarouselLanguage.options.map((lang) => (
                  <option key={lang} value={lang}>
                    {t(`languages.${lang}`)}
                  </option>
                ))}
              </select>
            </label>
          )}

          {problem ? (
            <p role="alert" className="text-sm text-danger">
              {problem}{' '}
              {price.mode === 'single' && price.productId && standard === null ? (
                <Link href={`/products/${price.productId}`} className="font-semibold underline">
                  {t('openProduct')}
                </Link>
              ) : null}
            </p>
          ) : preview?.ok ? (
            <OfferPreview text={preview.text} label={t('preview')} />
          ) : price.mode === 'bulk' && offer ? (
            <p className="text-xs text-ink-muted">{t('bulkPreview')}</p>
          ) : null}
        </div>
      )}
    </div>
  );
}

/** The exact words that go on the image, roughly as they will look. */
function OfferPreview({ text, label }: { text: OfferText; label: string }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-ink-muted">{label}</span>
      {text.deal ? (
        <span className="rounded-full bg-[#E11D48] px-2.5 py-0.5 font-bold text-white">
          {text.deal}
        </span>
      ) : null}
      {text.wasPrice ? <s className="text-ink-muted">{text.wasPrice}</s> : null}
      {text.price ? <span className="font-display text-base font-bold">{text.price}</span> : null}
    </div>
  );
}

function NumberSelect({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className="flex items-center gap-1.5">
      <span className="sr-only">{label}</span>
      <select
        aria-label={label}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-10 w-16 rounded-[var(--radius-control)] bg-surface px-2 text-center font-semibold tabular-nums ring-1 ring-line ring-inset"
      >
        {Array.from({ length: 9 }, (_, i) => i + 1).map((n) => (
          <option key={n} value={n}>
            {n}
          </option>
        ))}
      </select>
    </label>
  );
}
