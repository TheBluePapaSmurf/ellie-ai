'use client';

import { Check, ListPlus, Plus, Star } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { Button, Modal, cn } from '@ellie/ui';
import type { ProductSummaryDto } from '../contracts';
import { ProductMenu, useDeleteProductsDialog, useNewListDialog } from './product-actions';
import { ProductFilterBar, useProductFilters } from './product-filters';
import { useProductLists } from './use-product-lists';
import { fetchAllProducts, useProductList } from './use-products';

/** Most products "add all" takes in one go (a bulk batch can't hold more anyway). */
const ADD_ALL_MAX = 200;

export interface ProductBrowserProps {
  open: boolean;
  onClose: () => void;
  /** single: a click chooses (the caller closes); multi: a click toggles. */
  mode: 'single' | 'multi';
  isSelected: (productId: string) => boolean;
  onPick: (product: ProductSummaryDto) => void;
  /** Multi only: adds several products at once (a whole list, or every result); answers a notice or null. */
  onAddMany?: (products: ProductSummaryDto[]) => string | null;
  /** Why this product can't be removed from the library here (null = it can). */
  cannotDelete?: (productId: string) => string | null;
  /** Products removed from the library (the caller drops them from its selection). */
  onDeleted?: (productIds: string[]) => void;
  /** Next to the close button (e.g. "3 products · 30 images"). */
  headerExtra?: ReactNode;
}

/**
 * The Studio's product pop-up: search, favourites, brand, list and sort, photo tiles, and per
 * product a ⋯ menu (favourite, add to a list, remove from the library). Filters stay while the
 * page is open, so reopening shows the same view.
 */
export function ProductBrowser({ open, onClose, mode, isSelected, onPick, onAddMany, cannotDelete, onDeleted, headerExtra }: ProductBrowserProps) {
  const t = useTranslations('products.browser');
  const controls = useProductFilters();
  const list = useProductList(24, controls.filters);
  const products = list.data?.pages.flatMap((page) => page.items) ?? [];
  const lists = useProductLists();
  const activeList = lists.data?.find((l) => l.id === controls.filters.listId) ?? null;
  const newList = useNewListDialog();
  const deleteDialog = useDeleteProductsDialog(onDeleted);
  const [notice, setNotice] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const addAll = async () => {
    if (!onAddMany) return;
    setAdding(true);
    setNotice(null);
    try {
      setNotice(onAddMany(await fetchAllProducts(controls.filters, ADD_ALL_MAX)));
    } catch {
      setNotice(t('addAllFailed'));
    } finally {
      setAdding(false);
    }
  };
  const canAddAll = mode === 'multi' && onAddMany && controls.narrowed && products.length > 0;

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title={mode === 'multi' ? t('titleMulti') : t('title')}
        headerExtra={headerExtra}
        closeButton={
          mode === 'multi' ? (
            <button type="button" onClick={onClose} className="flex h-9 items-center gap-1.5 rounded-full bg-ink px-3 text-sm font-medium text-white ring-1 ring-ink">
              <Check aria-hidden className="size-4" />
              {t('done')}
            </button>
          ) : undefined
        }
        closeLabel={t('close')}
        widthClassName="w-[min(880px,calc(100vw-2rem))]"
        toolbar={
          <div className="flex flex-col gap-2">
            <ProductFilterBar controls={controls} autoFocus />
            {canAddAll ? (
              <div className="flex flex-wrap items-center gap-3">
                <Button size="sm" variant="secondary" disabled={adding} onClick={() => void addAll()}>
                  <ListPlus aria-hidden className="size-4" />
                  {activeList && !controls.filters.q && !controls.filters.brand && !controls.filters.favorite
                    ? t('addList', { name: activeList.name, count: activeList.productCount })
                    : t('addResults')}
                </Button>
                {notice ? (
                  <span role="status" className="text-sm text-ink-muted">
                    {notice}
                  </span>
                ) : null}
              </div>
            ) : null}
          </div>
        }
        footer={
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Link href="/products" className="text-sm font-medium text-cyc hover:underline">
              {t('manage')}
            </Link>
            <Link href="/products/new" className="inline-flex items-center gap-1 text-sm font-medium text-cyc hover:underline">
              <Plus aria-hidden className="size-4" />
              {t('new')}
            </Link>
          </div>
        }
      >
        {list.isPending ? <p className="py-6 text-center text-sm text-ink-muted">{t('loading')}</p> : null}
        {list.isSuccess && products.length === 0 ? (
          <p className="py-6 text-center text-sm text-ink-muted">{controls.narrowed ? t('noResults') : t('empty')}</p>
        ) : null}
        {products.length > 0 ? (
          <div role={mode === 'multi' ? 'group' : 'radiogroup'} aria-label={t('products')} className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
            {products.map((product) => (
              <ProductTile
                key={product.id}
                product={product}
                role={mode === 'multi' ? 'checkbox' : 'radio'}
                selected={isSelected(product.id)}
                onSelect={() => onPick(product)}
                menu={
                  <ProductMenu
                    productId={product.id}
                    name={product.name}
                    favorite={product.favorite}
                    onNewList={() => newList.open([product.id])}
                    onDelete={() => deleteDialog.ask([product.id])}
                    cannotDelete={cannotDelete?.(product.id) ?? undefined}
                  />
                }
              />
            ))}
          </div>
        ) : null}
        {list.hasNextPage ? (
          <Button variant="secondary" size="sm" className="self-center" disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
            {list.isFetchingNextPage ? t('loading') : t('loadMore')}
          </Button>
        ) : null}
      </Modal>
      {/* Siblings of the pop-up (not inside it), so each opens on top as its own dialog. */}
      {newList.dialog}
      {deleteDialog.dialog}
    </>
  );
}

function ProductTile({
  product,
  role,
  selected,
  onSelect,
  menu,
}: {
  product: ProductSummaryDto;
  role: 'radio' | 'checkbox';
  selected: boolean;
  onSelect: () => void;
  menu: ReactNode;
}) {
  return (
    <div className="relative">
      <button
        type="button"
        role={role}
        aria-checked={selected}
        autoFocus={selected && role === 'radio'}
        onClick={onSelect}
        className={cn(
          'flex w-full flex-col gap-2 rounded-[var(--radius-control)] p-2 text-left ring-1 transition-colors focus-visible:ring-2 focus-visible:ring-cyc focus-visible:outline-none',
          selected ? 'bg-cyc-soft ring-2 ring-cyc' : 'ring-line hover:ring-ink-muted/50',
        )}
      >
        <span className="grid aspect-square w-full place-items-center overflow-hidden rounded-md bg-backdrop">
          {product.coverThumbUrl ? <img src={product.coverThumbUrl} alt="" loading="lazy" className="size-full object-cover" /> : null}
        </span>
        <span className="flex flex-col gap-0.5 px-0.5">
          <span className="line-clamp-2 text-sm leading-snug font-medium">{product.name}</span>
          <span className="flex items-center gap-1 truncate text-xs text-ink-muted">
            {product.favorite ? <Star aria-hidden className="size-3 shrink-0 fill-softbox text-softbox" /> : null}
            {product.brand}
          </span>
        </span>
      </button>
      {selected ? <Check aria-hidden className="pointer-events-none absolute top-4 left-4 size-5 rounded-full bg-cyc p-0.5 text-white" /> : null}
      <div className="absolute top-3.5 right-3.5">{menu}</div>
    </div>
  );
}
