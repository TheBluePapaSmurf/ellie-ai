'use client';

import { Plus, Star } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Button } from '@ellie/ui';
import type { ProductSummaryDto } from '../contracts';
import { ShopImportPanel } from './shop-import-panel';
import { useProductList, useToggleFavorite } from './use-products';

export function ProductLibrary() {
  const t = useTranslations('products.library');
  const list = useProductList();
  const products = list.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <div className="flex flex-col gap-10">
      <header className="flex flex-wrap items-end justify-between gap-6">
        <div className="flex max-w-xl flex-col gap-2">
          <h1 className="font-display text-[clamp(2rem,4vw,3rem)] leading-[1.05] font-semibold tracking-[-0.025em]">
            {t('title')}
          </h1>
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

      {list.isPending ? <p className="text-ink-muted">{t('loading')}</p> : null}
      {list.isError ? <p role="alert" className="text-danger">{t('error')}</p> : null}

      {list.isSuccess && products.length === 0 ? (
        <div className="flex flex-col items-start gap-3 rounded-[var(--radius-panel)] border border-dashed border-ink-muted/40 p-10">
          <h2 className="font-display text-xl font-semibold">{t('emptyTitle')}</h2>
          <p className="max-w-md text-ink-muted">{t('emptyBody')}</p>
          <Button asChild className="mt-2">
            <Link href="/products/new">{t('new')}</Link>
          </Button>
        </div>
      ) : null}

      {products.length > 0 ? (
        <ul className="grid grid-cols-2 gap-x-5 gap-y-8 sm:grid-cols-3 lg:grid-cols-4">
          {products.map((product) => (
            <li key={product.id} className="relative">
              <ProductCard product={product} />
              <FavoriteButton id={product.id} favorite={product.favorite} />
            </li>
          ))}
        </ul>
      ) : null}

      {list.hasNextPage ? (
        <Button
          variant="secondary"
          className="self-center"
          disabled={list.isFetchingNextPage}
          onClick={() => void list.fetchNextPage()}
        >
          {t('loadMore')}
        </Button>
      ) : null}
    </div>
  );
}

function ProductCard({ product }: { product: ProductSummaryDto }) {
  const t = useTranslations('products.library');
  return (
    <Link href={`/products/${product.id}`} className="group flex flex-col gap-3 rounded-[var(--radius-panel)]">
      <div className="aspect-square overflow-hidden rounded-[var(--radius-panel)] bg-surface ring-1 ring-line transition-shadow group-hover:ring-ink-muted/50">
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
          {product.fromLibrary ? ` · ${t('fromLibrary')}` : null}
        </span>
      </div>
    </Link>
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
