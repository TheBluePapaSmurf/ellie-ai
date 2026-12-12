'use client';

import { Check, ListMinus, MoreHorizontal, Pencil, Plus, Star, StarOff, Trash2, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState, type ComponentProps } from 'react';
import { ApiError, Button, ConfirmDialog, Menu, MenuContent, MenuItem, MenuTrigger, cn } from '@ellie/ui';
import { PRODUCT_SORTS, productFilterParams, type ProductFilters, type ProductListDto, type ProductSort, type ProductSummaryDto } from '../contracts';
import { AddToListItems, ListNameDialog, useDeleteProductsDialog, useNewListDialog } from './product-actions';
import { ProductFilterBar, useProductFilters } from './product-filters';
import { ShopImportPanel } from './shop-import-panel';
import { useChangeListProducts, useDeleteList, useProductLists, useRenameList } from './use-product-lists';
import { useBulkFavorite, useProductList, useToggleFavorite } from './use-products';

/** Filters from the address bar (same names as the API's query), so links and Back keep them. */
function filtersFromUrl(params: URLSearchParams): ProductFilters {
  const sort = params.get('sort');
  return {
    q: params.get('q') ?? undefined,
    favorite: params.get('favorite') === 'true' || undefined,
    brand: params.get('brand') ?? undefined,
    listId: params.get('listId') ?? undefined,
    sort: PRODUCT_SORTS.includes(sort as ProductSort) ? (sort as ProductSort) : undefined,
  };
}

export function ProductLibrary() {
  const t = useTranslations('products.library');
  const tb = useTranslations('products.bulk');
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const controls = useProductFilters(filtersFromUrl(new URLSearchParams(searchParams.toString())), (filters) => {
    const query = productFilterParams(filters).toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  });
  const list = useProductList(24, controls.filters);
  const products = list.data?.pages.flatMap((page) => page.items) ?? [];
  const lists = useProductLists();
  const activeList = lists.data?.find((l) => l.id === controls.filters.listId) ?? null;

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const toggle = (id: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const allShown = products.length > 0 && products.every((p) => selected.has(p.id));
  const newList = useNewListDialog();
  const deleteDialog = useDeleteProductsDialog((ids) => setSelected((current) => new Set([...current].filter((id) => !ids.includes(id)))));

  return (
    <div className="flex flex-col gap-8 pb-24">
      <header className="flex flex-wrap items-end justify-between gap-6">
        <div className="flex max-w-xl flex-col gap-2">
          <h1 className="font-display text-[clamp(2rem,4vw,3rem)] leading-[1.05] font-semibold tracking-[-0.025em]">{t('title')}</h1>
          <p className="text-ink-muted">{t('intro')}</p>
        </div>
        <Button asChild>
          <Link href="/products/new">
            <Plus aria-hidden className="size-4" />
            {t('new')}
          </Link>
        </Button>
      </header>

      <ShopImportPanel />

      <div className="flex flex-col gap-3">
        <ListChips
          lists={lists.data ?? []}
          activeId={controls.filters.listId}
          onPick={(listId) => controls.update({ listId })}
          onNew={() => newList.open()}
        />
        <ProductFilterBar controls={controls} showList={false} />
        {activeList ? <ActiveListBar list={activeList} onDeleted={() => controls.update({ listId: undefined })} /> : null}
      </div>

      {list.isPending ? <p className="text-ink-muted">{t('loading')}</p> : null}
      {list.isError ? (
        <p role="alert" className="text-danger">
          {t('error')}
        </p>
      ) : null}

      {list.isSuccess && products.length === 0 && !controls.narrowed ? (
        <div className="flex flex-col items-start gap-3 rounded-[var(--radius-panel)] border border-dashed border-ink-muted/40 p-10">
          <h2 className="font-display text-xl font-semibold">{t('emptyTitle')}</h2>
          <p className="max-w-md text-ink-muted">{t('emptyBody')}</p>
          <Button asChild className="mt-2">
            <Link href="/products/new">{t('new')}</Link>
          </Button>
        </div>
      ) : null}
      {list.isSuccess && products.length === 0 && controls.narrowed ? (
        <div className="flex flex-col items-start gap-3 rounded-[var(--radius-panel)] border border-dashed border-ink-muted/40 p-8">
          <p className="text-ink-muted">{activeList && !controls.filters.q ? t('emptyList') : t('noResults')}</p>
          <Button variant="secondary" size="sm" onClick={controls.clear}>
            {t('clearFilters')}
          </Button>
        </div>
      ) : null}

      {products.length > 0 ? (
        <div className="flex flex-col gap-4">
          <label className="flex items-center gap-2 self-start text-sm text-ink-muted">
            <input
              type="checkbox"
              checked={allShown}
              onChange={() =>
                setSelected((current) => {
                  const next = new Set(current);
                  products.forEach((p) => (allShown ? next.delete(p.id) : next.add(p.id)));
                  return next;
                })
              }
              className="size-4 accent-[var(--color-cyc)]"
            />
            {t('selectAll', { count: products.length })}
          </label>
          <ul className="grid grid-cols-2 gap-x-5 gap-y-8 sm:grid-cols-3 lg:grid-cols-4">
            {products.map((product) => (
              <li key={product.id} className="relative">
                <ProductCard product={product} selected={selected.has(product.id)} />
                <SelectBox name={product.name} checked={selected.has(product.id)} onChange={() => toggle(product.id)} />
                <FavoriteButton id={product.id} favorite={product.favorite} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {list.hasNextPage ? (
        <Button variant="secondary" className="self-center" disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
          {t('loadMore')}
        </Button>
      ) : null}

      {selected.size > 0 ? (
        <BulkBar
          ids={[...selected]}
          activeList={activeList}
          onClear={() => setSelected(new Set())}
          onNewList={() => newList.open([...selected])}
          onDelete={() => deleteDialog.ask([...selected])}
          label={tb('selected', { count: selected.size })}
        />
      ) : null}
      {newList.dialog}
      {deleteDialog.dialog}
    </div>
  );
}

function ProductCard({ product, selected }: { product: ProductSummaryDto; selected: boolean }) {
  const t = useTranslations('products.library');
  return (
    <Link href={`/products/${product.id}`} className="group flex flex-col gap-3 rounded-[var(--radius-panel)]">
      <div
        className={cn(
          'aspect-square overflow-hidden rounded-[var(--radius-panel)] bg-surface ring-1 transition-shadow',
          selected ? 'ring-2 ring-cyc' : 'ring-line group-hover:ring-ink-muted/50',
        )}
      >
        {product.coverThumbUrl ? (
          // Plain img: signed URLs; thumbnails are already sized WebP files.
          <img src={product.coverThumbUrl} alt="" loading="lazy" decoding="async" className="size-full object-cover" />
        ) : null}
      </div>
      <div className="flex flex-col gap-0.5 px-1">
        <span className="text-sm text-ink-muted">{product.brand}</span>
        <span className="leading-snug font-medium">{product.name}</span>
        <span className="text-sm text-ink-muted">
          {t('photoCount', { count: product.imageCount })}
          {product.fromShop ? ` · ${t('fromShop')}` : null}
        </span>
      </div>
    </Link>
  );
}

/** Selection checkbox on the card's photo, outside the link. */
function SelectBox({ name, checked, onChange }: { name: string; checked: boolean; onChange: () => void }) {
  const t = useTranslations('products.bulk');
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={t('select', { name })}
      onClick={onChange}
      className={cn(
        'absolute top-2 left-2 grid size-7 place-items-center rounded-md shadow-sm ring-1 transition',
        checked ? 'bg-cyc text-white ring-cyc' : 'bg-surface/90 text-transparent ring-line hover:text-ink-muted',
      )}
    >
      <Check aria-hidden className="size-4" />
    </button>
  );
}

/** All products, then each list with its count, then "+ New list". */
function ListChips({
  lists,
  activeId,
  onPick,
  onNew,
}: {
  lists: ProductListDto[];
  activeId: string | undefined;
  onPick: (listId: string | undefined) => void;
  onNew: () => void;
}) {
  const t = useTranslations('products.lists');
  const chip = (active: boolean) =>
    cn(
      'inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-sm font-medium ring-1 ring-inset transition-colors',
      active ? 'bg-ink text-white ring-ink' : 'bg-surface ring-line hover:ring-ink-muted/50',
    );
  return (
    <nav aria-label={t('label')} className="flex flex-wrap items-center gap-2">
      <button type="button" aria-pressed={!activeId} className={chip(!activeId)} onClick={() => onPick(undefined)}>
        {t('all')}
      </button>
      {lists.map((list) => (
        <button key={list.id} type="button" aria-pressed={activeId === list.id} className={chip(activeId === list.id)} onClick={() => onPick(list.id)}>
          {list.name}
          <span className={cn('tabular-nums', activeId === list.id ? 'text-white/70' : 'text-ink-muted')}>{list.productCount}</span>
        </button>
      ))}
      <button type="button" onClick={onNew} className="inline-flex h-9 items-center gap-1 rounded-full px-3 text-sm font-medium text-cyc hover:bg-cyc-soft">
        <Plus aria-hidden className="size-4" />
        {t('new')}
      </button>
    </nav>
  );
}

/** The open list: rename or delete it (its products stay). */
function ActiveListBar({ list, onDeleted }: { list: ProductListDto; onDeleted: () => void }) {
  const t = useTranslations('products.lists');
  const rename = useRenameList();
  const remove = useDeleteList();
  const [renaming, setRenaming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  return (
    <div className="flex items-center gap-2 text-sm text-ink-muted">
      <span>{t('showing', { name: list.name, count: list.productCount })}</span>
      <Menu>
        <MenuTrigger asChild>
          <button type="button" aria-label={t('actions', { name: list.name })} className="grid size-8 place-items-center rounded-full hover:bg-backdrop">
            <MoreHorizontal aria-hidden className="size-4" />
          </button>
        </MenuTrigger>
        <MenuContent align="start">
          <MenuItem onSelect={() => setRenaming(true)}>
            <Pencil aria-hidden className="size-4 text-ink-muted" />
            {t('rename')}
          </MenuItem>
          <MenuItem onSelect={() => setDeleting(true)} className="text-danger">
            <Trash2 aria-hidden className="size-4" />
            {t('delete')}
          </MenuItem>
        </MenuContent>
      </Menu>
      <ListNameDialog
        open={renaming}
        title={t('renameTitle')}
        initialName={list.name}
        confirmLabel={t('save')}
        pending={rename.isPending}
        error={rename.isError ? (rename.error instanceof ApiError && rename.error.message) || t('failed') : null}
        onCancel={() => {
          setRenaming(false);
          rename.reset();
        }}
        onSave={(name) => rename.mutate({ id: list.id, name }, { onSuccess: () => setRenaming(false) })}
      />
      <ConfirmDialog
        open={deleting}
        danger
        title={t('deleteTitle', { name: list.name })}
        body={t('deleteBody')}
        confirmLabel={t('deleteConfirm')}
        cancelLabel={t('cancel')}
        pending={remove.isPending}
        error={remove.isError ? t('failed') : null}
        onCancel={() => setDeleting(false)}
        onConfirm={() =>
          remove.mutate(list.id, {
            onSuccess: () => {
              setDeleting(false);
              onDeleted();
            },
          })
        }
      />
    </div>
  );
}

/** Actions for the selected products, fixed at the bottom of the screen. */
function BulkBar({
  ids,
  activeList,
  label,
  onClear,
  onNewList,
  onDelete,
}: {
  ids: string[];
  activeList: ProductListDto | null;
  label: string;
  onClear: () => void;
  onNewList: () => void;
  onDelete: () => void;
}) {
  const t = useTranslations('products.bulk');
  const favorite = useBulkFavorite();
  const change = useChangeListProducts();
  const busy = favorite.isPending || change.isPending;
  return (
    <div role="region" aria-label={t('region')} className="fixed inset-x-0 bottom-4 z-40 flex justify-center px-4">
      <div className="flex max-w-full flex-wrap items-center gap-1 rounded-full bg-ink py-2 pr-2 pl-4 text-white shadow-[0_16px_40px_-12px_rgba(27,29,42,0.6)]">
        <span className="text-sm font-medium tabular-nums">{label}</span>
        <button type="button" onClick={onClear} aria-label={t('clear')} className="grid size-8 place-items-center rounded-full hover:bg-white/10">
          <X aria-hidden className="size-4" />
        </button>
        <span aria-hidden className="mx-1 h-5 w-px bg-white/20" />
        <BarButton disabled={busy} onClick={() => favorite.mutate({ productIds: ids, favorite: true })}>
          <Star aria-hidden className="size-4" />
          {t('favorite')}
        </BarButton>
        <BarButton disabled={busy} onClick={() => favorite.mutate({ productIds: ids, favorite: false })}>
          <StarOff aria-hidden className="size-4" />
          {t('unfavorite')}
        </BarButton>
        <Menu>
          <MenuTrigger asChild>
            <BarButton disabled={busy}>
              <Plus aria-hidden className="size-4" />
              {t('addToList')}
            </BarButton>
          </MenuTrigger>
          <MenuContent align="center" side="top">
            <AddToListItems productIds={ids} onNewList={onNewList} flat />
          </MenuContent>
        </Menu>
        {activeList ? (
          <BarButton disabled={busy} onClick={() => change.mutate({ id: activeList.id, remove: ids }, { onSuccess: onClear })}>
            <ListMinus aria-hidden className="size-4" />
            {t('removeFromList')}
          </BarButton>
        ) : null}
        <BarButton onClick={onDelete} className="text-[#ffb4b4]">
          <Trash2 aria-hidden className="size-4" />
          {t('delete')}
        </BarButton>
      </div>
    </div>
  );
}

function BarButton({ className, ...props }: ComponentProps<'button'>) {
  return (
    <button
      type="button"
      className={cn('inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-sm font-medium hover:bg-white/10 disabled:opacity-50', className)}
      {...props}
    />
  );
}

/** Favourites are in every Daily Drop. Sits on the card's photo, outside the link. */
export function FavoriteButton({ id, favorite, className = 'absolute top-2 right-2' }: { id: string; favorite: boolean; className?: string }) {
  const t = useTranslations('products.favorite');
  const toggle = useToggleFavorite();
  const on = toggle.isPending ? !favorite : favorite;
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={on ? t('remove') : t('add')}
      title={on ? t('remove') : t('add')}
      disabled={toggle.isPending}
      onClick={() => toggle.mutate({ id, favorite: !favorite })}
      className={`${className} grid size-9 place-items-center rounded-full bg-surface/90 shadow-sm ring-1 ring-line transition hover:bg-surface`}
    >
      <Star aria-hidden className={`size-4 ${on ? 'fill-softbox text-softbox' : 'text-ink-muted'}`} />
    </button>
  );
}
