'use client';

import { ListPlus, MoreHorizontal, Plus, Star, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { ApiError, Button, ConfirmDialog, Menu, MenuContent, MenuItem, MenuSeparator, MenuSub, MenuSubContent, MenuSubTrigger, MenuTrigger, Modal } from '@ellie/ui';
import { PRODUCT_LIST_NAME_MAX, type ProductListDto } from '../contracts';
import { useChangeListProducts, useCreateList, useProductLists } from './use-product-lists';
import { useBulkDelete, useBulkFavorite } from './use-products';

function errorText(error: unknown, fallback: string): string {
  return error instanceof ApiError && error.message ? error.message : fallback;
}

/** Asks for a list name: making a new list (optionally with products) or renaming one. */
export function ListNameDialog({
  open,
  title,
  initialName = '',
  confirmLabel,
  pending,
  error,
  onSave,
  onCancel,
}: {
  open: boolean;
  title: string;
  initialName?: string;
  confirmLabel: string;
  pending?: boolean;
  error?: string | null;
  onSave: (name: string) => void;
  onCancel: () => void;
}) {
  const t = useTranslations('products.lists');
  const [name, setName] = useState(initialName);
  const [lastOpen, setLastOpen] = useState(open);
  if (open !== lastOpen) {
    // Fresh name each time the dialog opens.
    setLastOpen(open);
    if (open) setName(initialName);
  }
  const submit = () => {
    if (name.trim()) onSave(name.trim());
  };
  return (
    <Modal
      open={open}
      onClose={onCancel}
      title={title}
      widthClassName="w-[min(440px,calc(100vw-2rem))]"
      closeButton={<span />}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onCancel} disabled={pending}>
            {t('cancel')}
          </Button>
          <Button onClick={submit} disabled={pending || !name.trim()}>
            {confirmLabel}
          </Button>
        </div>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        className="flex flex-col gap-1.5"
      >
        <label htmlFor="product-list-name" className="text-sm font-semibold">
          {t('nameLabel')}
        </label>
        <input
          id="product-list-name"
          autoFocus
          value={name}
          maxLength={PRODUCT_LIST_NAME_MAX}
          onChange={(e) => setName(e.target.value)}
          placeholder={t('namePlaceholder')}
          className="h-10 rounded-[var(--radius-control)] bg-surface px-3 text-sm ring-1 ring-line ring-inset focus-visible:ring-2 focus-visible:ring-cyc focus-visible:outline-none"
        />
        {error ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : null}
      </form>
    </Modal>
  );
}

/** "New list" for the given products: the name pop-up plus the request. Render `dialog`, call `open()`. */
export function useNewListDialog(onCreated?: (list: ProductListDto) => void) {
  const t = useTranslations('products.lists');
  const create = useCreateList();
  const [productIds, setProductIds] = useState<string[] | null>(null);
  const dialog = (
    <ListNameDialog
      open={productIds !== null}
      title={productIds && productIds.length > 0 ? t('newWithProducts', { count: productIds.length }) : t('new')}
      confirmLabel={t('create')}
      pending={create.isPending}
      error={create.isError ? errorText(create.error, t('failed')) : null}
      onCancel={() => {
        setProductIds(null);
        create.reset();
      }}
      onSave={(name) =>
        create.mutate(
          { name, productIds: productIds ?? [] },
          {
            onSuccess: (list) => {
              setProductIds(null);
              if (list) onCreated?.(list);
            },
          },
        )
      }
    />
  );
  return {
    open: (ids: string[] = []) => {
      create.reset();
      setProductIds(ids);
    },
    dialog,
  };
}

/**
 * Removes products from the library after asking. Soft delete: earlier content keeps them, they
 * leave every list. Render `dialog`, call `ask(ids)`.
 */
export function useDeleteProductsDialog(onDeleted?: (ids: string[]) => void) {
  const t = useTranslations('products.bulk');
  const remove = useBulkDelete();
  const [ids, setIds] = useState<string[] | null>(null);
  const dialog = (
    <ConfirmDialog
      open={ids !== null}
      danger
      title={t('deleteTitle', { count: ids?.length ?? 0 })}
      body={t('deleteBody', { count: ids?.length ?? 0 })}
      confirmLabel={t('deleteConfirm', { count: ids?.length ?? 0 })}
      cancelLabel={t('cancel')}
      pending={remove.isPending}
      error={remove.isError ? errorText(remove.error, t('failed')) : null}
      onCancel={() => {
        setIds(null);
        remove.reset();
      }}
      onConfirm={() => {
        if (!ids) return;
        remove.mutate(ids, {
          onSuccess: () => {
            onDeleted?.(ids);
            setIds(null);
          },
        });
      }}
    />
  );
  return {
    ask: (productIds: string[]) => {
      remove.reset();
      setIds(productIds);
    },
    dialog,
  };
}

/**
 * Menu entries: put the products in one of the user's lists, or in a new one. `flat` lists them
 * straight in the menu (a menu of its own); otherwise they sit in an "Add to list" submenu.
 */
export function AddToListItems({ productIds, onNewList, flat = false }: { productIds: string[]; onNewList: () => void; flat?: boolean }) {
  const t = useTranslations('products.lists');
  const lists = useProductLists();
  const change = useChangeListProducts();
  const items = (
    <>
      {(lists.data ?? []).map((list) => (
        <MenuItem key={list.id} onSelect={() => change.mutate({ id: list.id, add: productIds })}>
          <span className="min-w-0 flex-1 truncate">{list.name}</span>
          <span className="text-xs text-ink-muted tabular-nums">{list.productCount}</span>
        </MenuItem>
      ))}
      {(lists.data ?? []).length > 0 ? <MenuSeparator /> : null}
      <MenuItem onSelect={onNewList}>
        <Plus aria-hidden className="size-4 text-ink-muted" />
        {t('newEllipsis')}
      </MenuItem>
    </>
  );
  if (flat) return items;
  return (
    <MenuSub>
      <MenuSubTrigger>
        <ListPlus aria-hidden className="size-4 text-ink-muted" />
        {t('addTo')}
      </MenuSubTrigger>
      <MenuSubContent>{items}</MenuSubContent>
    </MenuSub>
  );
}

/**
 * ⋯ menu on one product (Studio pop-up): favourite, add to a list, remove from the library.
 * `cannotDelete` explains why removing is off (the product chosen in a Studio without "no product").
 */
export function ProductMenu({
  productId,
  name,
  favorite,
  onNewList,
  onDelete,
  cannotDelete,
}: {
  productId: string;
  name: string;
  favorite: boolean;
  onNewList: () => void;
  onDelete: () => void;
  cannotDelete?: string;
}) {
  const t = useTranslations('products.browser');
  const tf = useTranslations('products.favorite');
  const favoriteMutation = useBulkFavorite();
  return (
    <Menu>
      <MenuTrigger asChild>
        <button
          type="button"
          aria-label={t('actionsFor', { name })}
          className="grid size-8 place-items-center rounded-full bg-surface/90 shadow-sm ring-1 ring-line transition hover:bg-surface"
        >
          <MoreHorizontal aria-hidden className="size-4" />
        </button>
      </MenuTrigger>
      <MenuContent align="end">
        <MenuItem onSelect={() => favoriteMutation.mutate({ productIds: [productId], favorite: !favorite })}>
          <Star aria-hidden className={favorite ? 'size-4 fill-softbox text-softbox' : 'size-4 text-ink-muted'} />
          {favorite ? tf('remove') : tf('add')}
        </MenuItem>
        <AddToListItems productIds={[productId]} onNewList={onNewList} />
        <MenuSeparator />
        <MenuItem disabled={Boolean(cannotDelete)} onSelect={onDelete} className="text-danger">
          <Trash2 aria-hidden className="size-4" />
          <span className="flex flex-col">
            {t('delete')}
            {cannotDelete ? <span className="text-xs text-ink-muted">{cannotDelete}</span> : null}
          </span>
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}
