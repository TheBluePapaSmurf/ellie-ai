'use client';

import { Check } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { cn } from '@ellie/ui';
import { useProductList } from './use-products';

/**
 * Product selector for the Studio (single and bulk generation). Reuses the cached library list,
 * so opening the Studio after the library costs no extra request.
 */
export function ProductPicker({
  value,
  onChange,
}: {
  value: string | null;
  onChange: (productId: string) => void;
}) {
  const t = useTranslations('products.picker');
  const list = useProductList();
  const products = list.data?.pages.flatMap((page) => page.items) ?? [];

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

  return (
    <div role="radiogroup" aria-label={t('label')} className="grid grid-cols-3 gap-3 sm:grid-cols-4">
      {products.map((product) => {
        const selected = product.id === value;
        return (
          <button
            key={product.id}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onChange(product.id)}
            className={cn(
              'relative flex flex-col gap-1.5 rounded-[var(--radius-control)] p-1.5 text-left ring-1 transition-colors',
              selected ? 'bg-cyc-soft ring-2 ring-cyc' : 'ring-line hover:ring-ink-muted/50',
            )}
          >
            <span className="aspect-square overflow-hidden rounded-md bg-backdrop">
              {product.coverThumbUrl ? (
                <img src={product.coverThumbUrl} alt="" loading="lazy" className="size-full object-cover" />
              ) : null}
            </span>
            <span className="truncate px-0.5 text-sm font-medium">{product.name}</span>
            {selected ? (
              <Check aria-hidden className="absolute top-3 right-3 size-5 rounded-full bg-cyc p-0.5 text-white" />
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
