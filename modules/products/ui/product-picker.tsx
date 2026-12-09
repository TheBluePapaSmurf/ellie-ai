'use client';

import { Search, X } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { Button, PickerField, type PickerOption } from '@ellie/ui';
import type { ProductSummaryDto } from '../contracts';
import { useProductList } from './use-products';

function toOption(p: ProductSummaryDto): PickerOption {
  return { value: p.id, title: p.name, description: p.brand, imageUrl: p.coverThumbUrl };
}

/**
 * Product field for the Studio: opens a centred pop-up with every product as a square photo tile.
 * Search (name, brand, TikTok product id) and "load more" page through large catalogues.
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
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  // Search as you type, without a request per keystroke.
  useEffect(() => {
    const timer = setTimeout(() => setSearch(text.trim()), 300);
    return () => clearTimeout(timer);
  }, [text]);
  const list = useProductList(24, search);
  const products = list.data?.pages.flatMap((page) => page.items) ?? [];
  // The chosen product stays shown in the field when a search or page no longer contains it.
  const [picked, setPicked] = useState<ProductSummaryDto | null>(null);
  const found = products.find((p) => p.id === value);
  useEffect(() => {
    if (found) setPicked(found);
  }, [found]);

  if (list.isSuccess && products.length === 0 && !search) {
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

  const selected = found ?? (picked?.id === value ? picked : undefined);
  return (
    <div className="flex flex-col gap-2">
      <PickerField
        label={t('label')}
        dialogTitle={t('choose')}
        placeholder={t('choose')}
        closeLabel={t('close')}
        value={value}
        onChange={(id) => {
          const product = products.find((p) => p.id === id);
          if (product) setPicked(product);
          onChange(id);
        }}
        options={products.map(toOption)}
        selectedOption={selected ? toOption(selected) : null}
        emptyText={list.isSuccess ? t('noResults') : undefined}
        toolbar={
          <label className="relative flex items-center">
            <Search aria-hidden className="pointer-events-none absolute left-3 size-4 text-ink-muted" />
            <input
              type="search"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={t('searchPlaceholder')}
              aria-label={t('search')}
              className="h-10 w-full rounded-[var(--radius-control)] bg-surface pr-3 pl-9 text-sm ring-1 ring-line ring-inset focus-visible:ring-2 focus-visible:ring-cyc focus-visible:outline-none"
            />
          </label>
        }
        more={
          list.hasNextPage ? (
            <Button
              variant="secondary"
              size="sm"
              className="self-center"
              disabled={list.isFetchingNextPage}
              onClick={() => void list.fetchNextPage()}
            >
              {list.isFetchingNextPage ? t('loading') : t('loadMore')}
            </Button>
          ) : null
        }
        footer={
          <Link href="/products" className="text-sm font-medium text-cyc hover:underline">
            {t('manage')}
          </Link>
        }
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
          <span
            key={i}
            className="-ml-1 size-4 rounded-full ring-2 ring-surface first:ml-0"
            style={{ background: color }}
          />
        ))}
      </span>
      {t('houseStyle')} ·
      <Link
        href={`/products/${productId}#house-style`}
        className="font-medium text-cyc hover:underline"
      >
        {t('editHouseStyle')}
      </Link>
    </p>
  );
}
