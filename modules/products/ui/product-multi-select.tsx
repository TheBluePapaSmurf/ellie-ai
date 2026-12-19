'use client';

import { Search } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { Button, MultiPickerField } from '@ellie/ui';
import { useProductList } from './use-products';

/**
 * Choose several products (no amounts): a pop-up with every product as a photo tile, with search
 * and "load more". Used where something is meant for a set of products (e.g. a user's own template).
 */
export function ProductMultiSelect({ label, value, onChange, max }: { label: string; value: readonly string[]; onChange: (productIds: string[]) => void; max?: number }) {
  const t = useTranslations('products.picker');
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  // Search as you type, without a request per keystroke.
  useEffect(() => {
    const timer = setTimeout(() => setSearch(text.trim()), 300);
    return () => clearTimeout(timer);
  }, [text]);
  const list = useProductList(24, { q: search });
  const products = list.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <MultiPickerField
      label={label}
      closeLabel={t('close')}
      doneLabel={t('done')}
      placeholder={value.length > 0 ? t('chosenCount', { count: value.length }) : t('chooseSeveral')}
      // Chosen products outside this page or search still count: the field shows how many.
      hint={value.length > 0 ? t('chosenCount', { count: value.length }) : undefined}
      values={value}
      onChange={onChange}
      {...(max ? { max, countLabel: (count: number, most: number) => t('chosenOf', { count, max: most }) } : {})}
      options={products.map((p) => ({ value: p.id, title: p.name, description: p.brand, imageUrl: p.coverThumbUrl }))}
      emptyText={list.isSuccess ? (search ? t('noResults') : t('empty')) : undefined}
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
          <Button variant="secondary" size="sm" className="self-center" disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
            {list.isFetchingNextPage ? t('loading') : t('loadMore')}
          </Button>
        ) : null
      }
    />
  );
}
