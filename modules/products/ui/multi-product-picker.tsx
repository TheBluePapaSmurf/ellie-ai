'use client';

import { ListPlus, Minus, Plus, X } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button } from '@ellie/ui';
import type { ProductSummaryDto } from '../contracts';
import { planBulkAdd, setProductCount, type PickerLimits, type ProductCount } from './bulk-add';
import { useNewListDialog } from './product-actions';
import { ProductBrowser } from './product-browser';
import { useProductList } from './use-products';

export type { PickerLimits, ProductCount } from './bulk-add';

/**
 * Bulk selector: the chosen products with an image count each in the side panel; the pop-up
 * searches and filters the library and can add a whole list at once (within the batch limits).
 */
export function MultiProductPicker({
  value,
  onChange,
  limits,
}: {
  value: ProductCount[];
  onChange: (next: ProductCount[]) => void;
  limits: PickerLimits;
}) {
  const t = useTranslations('products.picker');
  const [open, setOpen] = useState(false);
  const first = useProductList(24);
  const firstPage = first.data?.pages.flatMap((page) => page.items) ?? [];
  // Products seen in the pop-up, so the panel can show the chosen ones whatever the pop-up shows now.
  const [known, setKnown] = useState<Map<string, ProductSummaryDto>>(new Map());
  const remember = (products: ProductSummaryDto[]) =>
    setKnown((current) => {
      const next = new Map(current);
      products.forEach((p) => next.set(p.id, p));
      return next;
    });
  const summaryOf = (id: string) => known.get(id) ?? firstPage.find((p) => p.id === id);
  const newList = useNewListDialog();

  const chosen = new Set(value.map((v) => v.productId));
  const total = value.reduce((sum, v) => sum + v.count, 0);
  const totalText = t('selectionTotal', { products: value.length, images: total, max: limits.total });

  if (first.isSuccess && firstPage.length === 0 && value.length === 0) {
    return (
      <p className="text-sm text-ink-muted">
        {t('empty')}{' '}
        <Link href="/products/new" className="font-medium text-cyc hover:underline">
          {t('add')}
        </Link>
      </p>
    );
  }

  const toggle = (product: ProductSummaryDto) => {
    remember([product]);
    if (chosen.has(product.id)) onChange(value.filter((v) => v.productId !== product.id));
    else onChange(planBulkAdd(value, [product.id], limits).next);
  };

  return (
    <div className="flex flex-col gap-3">
      <Button variant="secondary" onClick={() => setOpen(true)} aria-haspopup="dialog" className="justify-start">
        <Plus aria-hidden className="size-4" />
        {value.length === 0 ? t('chooseProducts') : t('changeProducts')}
      </Button>

      {value.length > 0 ? (
        <>
          <ul aria-label={t('chosen')} className="flex flex-col gap-2">
            {value.map((line) => {
              const product = summaryOf(line.productId);
              const name = product?.name ?? t('unknownProduct');
              return (
                <li key={line.productId} className="flex items-center gap-2 rounded-[var(--radius-control)] bg-surface p-1.5 ring-1 ring-line">
                  <span className="size-10 shrink-0 overflow-hidden rounded-md bg-backdrop">
                    {product?.coverThumbUrl ? <img src={product.coverThumbUrl} alt="" className="size-full object-cover" /> : null}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">{name}</span>
                  <div className="flex items-center rounded-md bg-backdrop">
                    <button
                      type="button"
                      aria-label={t('fewer')}
                      onClick={() => onChange(setProductCount(value, line.productId, line.count - 1, limits))}
                      className="grid size-7 place-items-center rounded hover:bg-line/60"
                    >
                      <Minus aria-hidden className="size-3.5" />
                    </button>
                    <input
                      type="number"
                      min={1}
                      max={limits.perProduct}
                      value={line.count}
                      aria-label={t('imagesFor', { name })}
                      onChange={(e) => onChange(setProductCount(value, line.productId, Number(e.target.value), limits))}
                      className="w-10 bg-transparent text-center text-sm font-medium tabular-nums focus:outline-none"
                    />
                    <button
                      type="button"
                      aria-label={t('more')}
                      onClick={() => onChange(setProductCount(value, line.productId, line.count + 1, limits))}
                      className="grid size-7 place-items-center rounded hover:bg-line/60"
                    >
                      <Plus aria-hidden className="size-3.5" />
                    </button>
                  </div>
                  <button
                    type="button"
                    aria-label={t('removeFromSelection', { name })}
                    onClick={() => onChange(value.filter((v) => v.productId !== line.productId))}
                    className="grid size-7 place-items-center rounded text-ink-muted hover:bg-backdrop hover:text-ink"
                  >
                    <X aria-hidden className="size-4" />
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted">
            <span className="tabular-nums">{totalText}</span>
            <span className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => newList.open(value.map((v) => v.productId))}
                className="inline-flex items-center gap-1 font-medium text-cyc hover:underline"
              >
                <ListPlus aria-hidden className="size-3.5" />
                {t('saveAsList')}
              </button>
              <button type="button" onClick={() => onChange([])} className="font-medium hover:text-ink">
                {t('clearAll')}
              </button>
            </span>
          </div>
        </>
      ) : null}

      <ProductBrowser
        open={open}
        onClose={() => setOpen(false)}
        mode="multi"
        isSelected={(id) => chosen.has(id)}
        onPick={toggle}
        onAddMany={(products) => {
          remember(products);
          const plan = planBulkAdd(value, products.map((p) => p.id), limits);
          onChange(plan.next);
          if (plan.skipped > 0) return t('skipped', { added: plan.added, count: plan.skipped });
          return plan.added === 0 ? t('allChosen') : t('added', { count: plan.added });
        }}
        onDeleted={(ids) => onChange(value.filter((v) => !ids.includes(v.productId)))}
        headerExtra={<span className="hidden text-sm text-ink-muted tabular-nums sm:inline">{totalText}</span>}
      />
      {newList.dialog}
    </div>
  );
}
