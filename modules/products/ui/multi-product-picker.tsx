'use client';

import { Check, Minus, Plus } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { cn } from '@ellie/ui';
import { useProductList } from './use-products';

export interface ProductCount {
  productId: string;
  count: number;
}

/**
 * Bulk selector: pick several products and how many images each. Reuses the cached library list.
 */
export function MultiProductPicker({
  value,
  onChange,
  maxPerProduct,
}: {
  value: ProductCount[];
  onChange: (next: ProductCount[]) => void;
  maxPerProduct: number;
}) {
  const t = useTranslations('products.picker');
  const list = useProductList();
  const products = list.data?.pages.flatMap((page) => page.items) ?? [];
  const countOf = new Map(value.map((v) => [v.productId, v.count]));

  if (list.isSuccess && products.length === 0) {
    return (
      <p className="text-sm text-ink-muted">
        {t('empty')}{' '}
        <Link href="/products/new" className="font-medium text-cyc hover:underline">
          {t('add')}
        </Link>
      </p>
    );
  }

  const toggle = (productId: string) =>
    onChange(countOf.has(productId) ? value.filter((v) => v.productId !== productId) : [...value, { productId, count: 10 }]);
  const setCount = (productId: string, count: number) =>
    onChange(value.map((v) => (v.productId === productId ? { ...v, count: Math.min(maxPerProduct, Math.max(1, count)) } : v)));

  return (
    <ul aria-label={t('label')} className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {products.map((product) => {
        const count = countOf.get(product.id);
        const selected = count !== undefined;
        return (
          <li
            key={product.id}
            className={cn(
              'flex flex-col gap-2 rounded-[var(--radius-control)] p-1.5 ring-1 transition-colors',
              selected ? 'bg-cyc-soft ring-2 ring-cyc' : 'ring-line',
            )}
          >
            <button type="button" aria-pressed={selected} onClick={() => toggle(product.id)} className="relative flex flex-col gap-1.5 text-left">
              <span className="aspect-square overflow-hidden rounded-md bg-backdrop">
                {product.coverThumbUrl ? <img src={product.coverThumbUrl} alt="" loading="lazy" className="size-full object-cover" /> : null}
              </span>
              <span className="truncate px-0.5 text-sm font-medium">{product.name}</span>
              {selected ? <Check aria-hidden className="absolute top-2 right-2 size-5 rounded-full bg-cyc p-0.5 text-white" /> : null}
            </button>
            {selected ? (
              <div className="flex items-center justify-between gap-1 rounded-md bg-surface p-1">
                <button type="button" aria-label={t('fewer')} onClick={() => setCount(product.id, count - 1)} className="grid size-7 place-items-center rounded hover:bg-backdrop">
                  <Minus aria-hidden className="size-3.5" />
                </button>
                <input
                  type="number"
                  min={1}
                  max={maxPerProduct}
                  value={count}
                  aria-label={t('imagesFor', { name: product.name })}
                  onChange={(e) => setCount(product.id, Number(e.target.value) || 1)}
                  className="w-12 bg-transparent text-center text-sm font-medium tabular-nums focus:outline-none"
                />
                <button type="button" aria-label={t('more')} onClick={() => setCount(product.id, count + 1)} className="grid size-7 place-items-center rounded hover:bg-backdrop">
                  <Plus aria-hidden className="size-3.5" />
                </button>
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
