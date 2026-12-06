'use client';

import { useQuery } from '@tanstack/react-query';
import { BadgePercent, Ban, Gift, Tag, TrendingDown, Truck } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';
import {
  CarouselLanguage,
  formatOffer,
  formatPrice,
  type Offer,
  type OfferPrice,
  type OfferPriceKind,
  type OfferText,
} from '@ellie/mod-prompt-engine/contracts';
import {
  PRODUCTS_API,
  parsePriceInput,
  type ProductDetailDto,
} from '@ellie/mod-products/contracts';
import { PickerField, TextField, apiFetch, cn } from '@ellie/ui';

/**
 * The Studio's price/deal state: one price action plus, optionally, a bundle deal and free shipping.
 * The offer itself is validated by the Prompt Engine's `Offer` schema on the server.
 */
export function useOfferState() {
  const [priceKind, setPriceKind] = useState<OfferPriceKind>('none');
  const [salePrice, setSalePrice] = useState('');
  const [percent, setPercent] = useState('20');
  const [bundleOn, setBundleOn] = useState(false);
  const [buy, setBuy] = useState(1);
  const [free, setFree] = useState(1);
  const [freeShipping, setFreeShipping] = useState(false);
  const [language, setLanguage] = useState<CarouselLanguage>('nl');

  /** Nothing about price or deals on the image. */
  const isEmpty = priceKind === 'none' && !bundleOn && !freeShipping;
  const clear = useCallback(() => {
    setPriceKind('none');
    setBundleOn(false);
    setFreeShipping(false);
  }, []);

  /** The offer for the request (null = none), or a problem the user has to fix first. */
  const build = (): { offer: Offer | null; problem: 'salePrice' | 'percent' | null } => {
    let price: OfferPrice;
    switch (priceKind) {
      case 'sale': {
        const cents = parsePriceInput(salePrice);
        if (!cents || Number.isNaN(cents)) return { offer: null, problem: 'salePrice' };
        price = { kind: 'sale', salePriceCents: cents };
        break;
      }
      case 'percent': {
        const value = Number(percent);
        if (!Number.isInteger(value) || value < 5 || value > 90) return { offer: null, problem: 'percent' };
        price = { kind: 'percent', percent: value };
        break;
      }
      default:
        price = { kind: priceKind };
    }
    if (isEmpty) return { offer: null, problem: null };
    return {
      offer: { price, ...(bundleOn ? { bundle: { buy, free } } : {}), ...(freeShipping ? { freeShipping: true } : {}) },
      problem: null,
    };
  };

  return {
    priceKind,
    setPriceKind,
    salePrice,
    setSalePrice,
    percent,
    setPercent,
    bundleOn,
    setBundleOn,
    buy,
    setBuy,
    free,
    setFree,
    freeShipping,
    setFreeShipping,
    language,
    setLanguage,
    isEmpty,
    clear,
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
    return offer?.price.kind === 'sale' ? t('problems.saleInBulk') : null;
  }
  if (price.standardPriceCents === undefined) return null;
  const result = formatOffer(offer, price.standardPriceCents, state.language);
  return result.ok ? null : t(`problems.${result.reason}`);
}

const ICONS: Record<OfferPriceKind, typeof Tag> = {
  none: Ban,
  standard: Tag,
  sale: TrendingDown,
  percent: BadgePercent,
};

/**
 * "Price & offer": a price action (none, standard, sale or discount %), plus a bundle deal and free
 * shipping that can be switched on next to it, with a live preview of the exact words on the image.
 */
export function OfferFields({
  state: s,
  price,
  onActivate,
  hideLanguage = false,
  note,
}: {
  state: OfferState;
  price: PriceContext;
  /** Called when the user switches something on (e.g. to turn on text on the image). */
  onActivate?: () => void;
  /** The carousel sets the language for all its copy, the deal wording included. */
  hideLanguage?: boolean;
  /** Extra line under the picker (e.g. "Shown on the last slide"). */
  note?: string;
}) {
  const t = useTranslations('generation.studio.offer');
  const tc = useTranslations('generation.studio');
  const kinds: OfferPriceKind[] = price.mode === 'bulk' ? ['none', 'standard', 'percent'] : ['none', 'standard', 'sale', 'percent'];
  const standard = price.mode === 'single' ? price.standardPriceCents : undefined;
  const standardText = standard ? formatPrice(standard, s.language) : null;
  const problem = useOfferProblem(s, price);
  const { offer } = s.build();
  const preview = offer && price.mode === 'single' && standard !== undefined ? formatOffer(offer, standard, s.language) : null;
  const turnOn = (apply: () => void) => {
    apply();
    onActivate?.();
  };

  return (
    <div className="flex flex-col gap-3">
      <PickerField
        label={t('label')}
        closeLabel={tc('close')}
        value={s.priceKind}
        onChange={(v) => (v === 'none' ? s.setPriceKind('none') : turnOn(() => s.setPriceKind(v as OfferPriceKind)))}
        hint={note && !s.isEmpty ? `${t(`kinds.${s.priceKind}.hint`)} ${note}` : t(`kinds.${s.priceKind}.hint`)}
        options={kinds.map((kind) => {
          const Icon = ICONS[kind];
          return { value: kind, title: t(`kinds.${kind}.label`), description: t(`kinds.${kind}.hint`), icon: <Icon aria-hidden className="size-6" /> };
        })}
      />

      {s.priceKind === 'sale' || s.priceKind === 'percent' || (s.priceKind === 'standard' && price.mode === 'bulk') ? (
        <div className="-mt-1 flex flex-col gap-3 rounded-[var(--radius-control)] bg-surface p-3 ring-1 ring-line ring-inset">
          {s.priceKind === 'sale' ? (
            <TextField
              label={t('salePrice')}
              placeholder={t('salePricePlaceholder')}
              inputMode="decimal"
              value={s.salePrice}
              onChange={(e) => s.setSalePrice(e.target.value)}
              hint={standardText ? t('salePriceHint', { price: standardText }) : t('salePriceHintNoStandard')}
            />
          ) : null}
          {s.priceKind === 'percent' ? (
            <TextField
              label={t('percent')}
              type="number"
              min={5}
              max={90}
              step={1}
              value={s.percent}
              onChange={(e) => s.setPercent(e.target.value)}
              hint={price.mode === 'bulk' ? t('percentHintBulk') : standardText ? t('percentHint', { price: standardText }) : t('percentHintNoStandard')}
            />
          ) : null}
          {s.priceKind === 'standard' ? <p className="text-xs text-ink-muted">{t('priceHintBulk')}</p> : null}
        </div>
      ) : null}

      <ExtraSwitch
        icon={Gift}
        label={t('bundleToggle')}
        hint={t('bundleToggleHint')}
        checked={s.bundleOn}
        onChange={(on) => (on ? turnOn(() => s.setBundleOn(true)) : s.setBundleOn(false))}
      >
        <div className="flex items-center gap-2 text-sm">
          <NumberSelect label={t('buy')} value={s.buy} onChange={s.setBuy} />
          <span aria-hidden className="font-semibold">
            +
          </span>
          <NumberSelect label={t('free')} value={s.free} onChange={s.setFree} />
          <span className="text-ink-muted">{t('freeWord')}</span>
        </div>
        <p className="text-xs text-ink-muted">{t('bundleHint', { buy: s.buy, free: s.free, total: s.buy + s.free })}</p>
      </ExtraSwitch>

      <ExtraSwitch
        icon={Truck}
        label={t('shippingToggle')}
        hint={t('shippingToggleHint')}
        checked={s.freeShipping}
        onChange={(on) => (on ? turnOn(() => s.setFreeShipping(true)) : s.setFreeShipping(false))}
      />

      {s.isEmpty ? null : (
        <div className="flex flex-col gap-3 rounded-[var(--radius-control)] bg-surface p-3 ring-1 ring-line ring-inset">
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

/** A switch for an add-on to the price (bundle deal, free shipping), with its own fields when on. */
function ExtraSwitch({
  icon: Icon,
  label,
  hint,
  checked,
  onChange,
  children,
}: {
  icon: typeof Tag;
  label: string;
  hint: string;
  checked: boolean;
  onChange: (on: boolean) => void;
  children?: React.ReactNode;
}) {
  return (
    <div className={cn('flex flex-col gap-2 rounded-[var(--radius-control)] p-3 ring-1 ring-inset', checked ? 'bg-surface ring-cyc/60' : 'ring-line')}>
      <label className="flex cursor-pointer items-start gap-3">
        <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-1 size-4 shrink-0 accent-[var(--color-cyc)]" />
        <Icon aria-hidden className="mt-0.5 size-5 shrink-0 text-ink-muted" />
        <span className="flex flex-col text-sm">
          <span className="font-semibold">{label}</span>
          <span className="text-ink-muted">{hint}</span>
        </span>
      </label>
      {checked && children ? <div className="flex flex-col gap-1.5 pl-7">{children}</div> : null}
    </div>
  );
}

/** The exact words that go on the image, roughly as they will look. */
function OfferPreview({ text, label }: { text: OfferText; label: string }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-ink-muted">{label}</span>
      {[text.deal, text.bundle].filter(Boolean).map((badge) => (
        <span key={badge} className="rounded-full bg-[#E11D48] px-2.5 py-0.5 font-bold text-white">
          {badge}
        </span>
      ))}
      {text.wasPrice ? <s className="text-ink-muted">{text.wasPrice}</s> : null}
      {text.price ? <span className="font-display text-base font-bold">{text.price}</span> : null}
      {text.shipping ? (
        <span className="inline-flex items-center gap-1 rounded-full bg-ink px-2.5 py-0.5 text-xs font-bold text-white">
          <Truck aria-hidden className="size-3.5" />
          {text.shipping}
        </span>
      ) : null}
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

/**
 * The Studio's full deal editor for one product, on its own (used by Daily Drops through page
 * composition): price action + bundle (buy N, get M free) + free shipping, combined freely, with a
 * preview of the exact words. Reports the offer, or the problem that blocks it, on every change.
 */
export function DealEditor({
  productId,
  language,
  onChange,
}: {
  productId: string | null;
  /** Wording language (set elsewhere, e.g. the Daily Drop settings). */
  language: CarouselLanguage;
  onChange: (result: { offer: Offer | null; problem: string | null }) => void;
}) {
  const state = useOfferState();
  const { setLanguage } = state;
  const price: PriceContext = { mode: 'single', productId, standardPriceCents: useStandardPrice(productId) };
  const problem = useOfferProblem(state, price);
  const { offer } = state.build();
  const key = JSON.stringify([offer, problem]);
  useEffect(() => setLanguage(language), [language, setLanguage]);
  useEffect(() => {
    onChange({ offer, problem });
    // Reported when the offer or its problem changes, not on every render.
  }, [key]);
  return <OfferFields state={state} price={price} hideLanguage />;
}
