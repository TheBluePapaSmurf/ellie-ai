'use client';

import { ChevronDown, X } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import type { ProductSummaryDto } from '../contracts';
import { ProductBrowser } from './product-browser';
import { useProductList } from './use-products';

/**
 * Product field for the Studio: opens the product pop-up (search, favourites, brand, list, sort;
 * per product favourite / add to list / remove from the library).
 */
export function ProductPicker({
  value,
  onChange,
  onClear,
}: {
  value: string | null;
  onChange: (productId: string) => void;
  /** Lets the user take the choice back (forms where "no product" is allowed). */
  onClear?: () => void;
}) {
  const t = useTranslations('products.picker');
  const [open, setOpen] = useState(false);
  // The first page tells whether there are products at all and usually holds the chosen one.
  const first = useProductList(24);
  const firstPage = first.data?.pages.flatMap((page) => page.items) ?? [];
  // The chosen product stays shown in the field when a search or page no longer contains it.
  const [picked, setPicked] = useState<ProductSummaryDto | null>(null);
  const found = firstPage.find((p) => p.id === value);
  useEffect(() => {
    if (found) setPicked(found);
  }, [found]);
  const selected = found ?? (picked?.id === value ? picked : undefined);

  if (first.isSuccess && firstPage.length === 0) {
    return (
      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-semibold">{t('label')}</span>
        <p className="text-sm text-ink-muted">
          {t('empty')}{' '}
          <Link href="/products/new" className="font-medium text-cyc hover:underline">
            {t('add')}
          </Link>
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-semibold">{t('label')}</span>
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-haspopup="dialog"
          aria-label={`${t('label')}: ${selected?.name ?? t('choose')}`}
          className="flex min-h-11 w-full items-center gap-3 rounded-[var(--radius-control)] bg-surface px-3 py-1.5 text-left ring-1 ring-line ring-inset hover:ring-ink-muted/50 focus-visible:ring-2 focus-visible:ring-cyc focus-visible:outline-none"
        >
          {selected?.coverThumbUrl ? <img src={selected.coverThumbUrl} alt="" className="size-9 shrink-0 rounded-md object-cover" /> : null}
          <span className={`min-w-0 flex-1 truncate text-[0.9375rem] ${selected ? '' : 'text-ink-muted'}`}>{selected?.name ?? t('choose')}</span>
          <ChevronDown aria-hidden className="size-4 shrink-0 text-ink-muted" />
        </button>
      </div>
      <ProductBrowser
        open={open}
        onClose={() => setOpen(false)}
        mode="single"
        isSelected={(id) => id === value}
        onPick={(product) => {
          setPicked(product);
          onChange(product.id);
          setOpen(false);
        }}
        // Without a "no product" state the chosen product must stay; elsewhere removing it clears the field.
        cannotDelete={(id) => (id === value && !onClear ? t('cannotDeleteChosen') : null)}
        onDeleted={(ids) => {
          if (value && ids.includes(value)) onClear?.();
        }}
      />
      {selected || (value && onClear) ? (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
          {selected ? <HouseStyleStrip productId={selected.id} colors={selected.brandColors} /> : <span />}
          {value && onClear ? (
            <button type="button" onClick={onClear} className="inline-flex items-center gap-1 text-xs font-medium text-ink-muted hover:text-ink">
              <X aria-hidden className="size-3.5" />
              {t('clear')}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** Shows that the product's house style is applied, with a link to change it. */
function HouseStyleStrip({ productId, colors }: { productId: string; colors: string[] | null }) {
  const t = useTranslations('products.picker');
  if (!colors) return <p className="text-xs text-ink-muted">{t('noHouseStyle')}</p>;
  return (
    <p className="flex items-center gap-2 text-xs text-ink-muted">
      <span aria-hidden className="flex">
        {colors.map((color, i) => (
          <span key={i} className="-ml-1 size-4 rounded-full ring-2 ring-surface first:ml-0" style={{ background: color }} />
        ))}
      </span>
      {t('houseStyle')} ·
      <Link href={`/products/${productId}#house-style`} className="font-medium text-cyc hover:underline">
        {t('editHouseStyle')}
      </Link>
    </p>
  );
}
