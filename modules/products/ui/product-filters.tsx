'use client';

import { Search, Star, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { cn } from '@ellie/ui';
import type { ProductFilters, ProductSort } from '../contracts';
import { useProductLists } from './use-product-lists';
import { useBrands } from './use-products';

export interface ProductFilterControls {
  /** What is typed in the search field (the search itself follows after a short pause). */
  text: string;
  setText: (text: string) => void;
  /** The filters to query with (`q` = the settled search). */
  filters: ProductFilters;
  update: (patch: Omit<ProductFilters, 'q'>) => void;
  clear: () => void;
  /** Anything narrows the list (sort doesn't count). */
  narrowed: boolean;
}

const SEARCH_PAUSE_MS = 300;

/**
 * Filter state for the library and the pickers: search as you type without a request per
 * keystroke. `onChange` hears every settled change (the library mirrors it in the URL).
 */
export function useProductFilters(initial: ProductFilters = {}, onChange?: (filters: ProductFilters) => void): ProductFilterControls {
  const [text, setText] = useState(initial.q ?? '');
  const [rest, setRest] = useState<Omit<ProductFilters, 'q'>>({ favorite: initial.favorite, brand: initial.brand, listId: initial.listId, sort: initial.sort });
  const [q, setQ] = useState(initial.q?.trim() ?? '');
  useEffect(() => {
    const timer = setTimeout(() => setQ(text.trim()), SEARCH_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [text]);

  const filters: ProductFilters = { ...rest, q: q || undefined };
  const key = JSON.stringify(filters);
  const listener = useRef(onChange);
  listener.current = onChange;
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    listener.current?.(JSON.parse(key) as ProductFilters);
  }, [key]);

  return {
    text,
    setText,
    filters,
    update: (patch) => setRest((current) => ({ ...current, ...patch })),
    clear: () => {
      setText('');
      setQ('');
      setRest((current) => ({ sort: current.sort }));
    },
    narrowed: Boolean(q || rest.favorite || rest.brand || rest.listId),
  };
}

const selectClass =
  'h-10 max-w-48 min-w-0 truncate rounded-[var(--radius-control)] bg-surface px-3 text-sm ring-1 ring-line ring-inset focus-visible:ring-2 focus-visible:ring-cyc focus-visible:outline-none';

/** Search, favourites, brand, list and sort, in one row that wraps on small screens. */
export function ProductFilterBar({
  controls,
  showList = true,
  autoFocus = false,
  className,
}: {
  controls: ProductFilterControls;
  showList?: boolean;
  /** Focus the search field (in a pop-up that just opened). */
  autoFocus?: boolean;
  className?: string;
}) {
  const t = useTranslations('products.filters');
  const brands = useBrands();
  const lists = useProductLists();
  const { filters } = controls;
  const brandChoices = brands.data ?? [];
  const listChoices = lists.data ?? [];

  return (
    <div className={cn('flex flex-wrap items-center gap-2', className)}>
      <label className="relative flex min-w-56 flex-1 items-center">
        <Search aria-hidden className="pointer-events-none absolute left-3 size-4 text-ink-muted" />
        <input
          type="search"
          autoFocus={autoFocus}
          value={controls.text}
          onChange={(e) => controls.setText(e.target.value)}
          placeholder={t('searchPlaceholder')}
          aria-label={t('search')}
          className="h-10 w-full rounded-[var(--radius-control)] bg-surface pr-3 pl-9 text-sm ring-1 ring-line ring-inset focus-visible:ring-2 focus-visible:ring-cyc focus-visible:outline-none"
        />
      </label>
      <button
        type="button"
        aria-pressed={Boolean(filters.favorite)}
        onClick={() => controls.update({ favorite: filters.favorite ? undefined : true })}
        className={cn(
          'flex h-10 items-center gap-1.5 rounded-[var(--radius-control)] px-3 text-sm font-medium ring-1 ring-inset',
          filters.favorite ? 'bg-cyc-soft text-ink ring-cyc' : 'bg-surface ring-line hover:ring-ink-muted/50',
        )}
      >
        <Star aria-hidden className={cn('size-4', filters.favorite ? 'fill-softbox text-softbox' : 'text-ink-muted')} />
        {t('favorites')}
      </button>
      {brandChoices.length > 1 || filters.brand ? (
        <select
          aria-label={t('brand')}
          value={filters.brand ?? ''}
          onChange={(e) => controls.update({ brand: e.target.value || undefined })}
          className={selectClass}
        >
          <option value="">{t('allBrands')}</option>
          {brandChoices.map((b) => (
            <option key={b.brand} value={b.brand}>
              {t('brandOption', { brand: b.brand, count: b.count })}
            </option>
          ))}
        </select>
      ) : null}
      {showList && (listChoices.length > 0 || filters.listId) ? (
        <select
          aria-label={t('list')}
          value={filters.listId ?? ''}
          onChange={(e) => controls.update({ listId: e.target.value || undefined })}
          className={selectClass}
        >
          <option value="">{t('allLists')}</option>
          {listChoices.map((l) => (
            <option key={l.id} value={l.id}>
              {t('listOption', { name: l.name, count: l.productCount })}
            </option>
          ))}
        </select>
      ) : null}
      <select
        aria-label={t('sort')}
        value={filters.sort ?? 'newest'}
        onChange={(e) => controls.update({ sort: e.target.value as ProductSort })}
        className={selectClass}
      >
        <option value="newest">{t('sortNewest')}</option>
        <option value="name">{t('sortName')}</option>
      </select>
      {controls.narrowed ? (
        <button type="button" onClick={controls.clear} className="inline-flex h-10 items-center gap-1 px-1 text-sm font-medium text-ink-muted hover:text-ink">
          <X aria-hidden className="size-4" />
          {t('clear')}
        </button>
      ) : null}
    </div>
  );
}
