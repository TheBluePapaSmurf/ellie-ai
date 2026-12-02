'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { PickerField } from '@ellie/ui';
import { useProductList } from './use-products';

/**
 * Product field for the Studio: opens a centred pop-up with every product as a square photo tile.
 * Reuses the cached library list.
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

  const selected = products.find((p) => p.id === value);
  return (
    <div className="flex flex-col gap-2">
      <PickerField
        label={t('label')}
        dialogTitle={t('choose')}
        placeholder={t('choose')}
        closeLabel={t('close')}
        value={value}
        onChange={onChange}
        options={products.map((p) => ({
          value: p.id,
          title: p.name,
          description: p.brand,
          imageUrl: p.coverThumbUrl,
        }))}
        footer={
          <Link href="/products" className="text-sm font-medium text-cyc hover:underline">
            {t('manage')}
          </Link>
        }
      />
      {selected ? <HouseStyleStrip productId={selected.id} colors={selected.brandColors} /> : null}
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
