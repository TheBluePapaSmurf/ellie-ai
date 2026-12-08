'use client';

import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useMemo, useRef, useState, type FormEvent } from 'react';
import { ApiError, Button, FormError, PhotoGrid, TextAreaField, TextField, usePhotoUploads, type PhotoUploadConfig } from '@ellie/ui';
import {
  ALLOWED_IMAGE_TYPES,
  CreateProductInput,
  MAX_IMAGE_BYTES,
  MAX_PRODUCT_IMAGES,
  parsePriceInput,
  priceInputValue,
  type ProductDetailsDraftDto,
} from '../contracts';
import { HouseStyle } from './house-style';
import { ProductOffer, type OfferDraft, type RenderDealEditor } from './product-offer';
import { ShopPageImport } from './shop-page-import';
import { requestUploadTicket, useDeleteProduct, useDetectBrandStyle, useProduct, useSaveProduct } from './use-products';
import { FavoriteButton } from './product-library';

const PHOTO_UPLOADS: PhotoUploadConfig = {
  max: MAX_PRODUCT_IMAGES,
  allowedTypes: ALLOWED_IMAGE_TYPES,
  maxBytes: MAX_IMAGE_BYTES,
  requestTicket: requestUploadTicket,
};

type FieldErrors = Partial<Record<'name' | 'brand' | 'description' | 'priceCents' | 'tiktokProductId' | 'offer' | 'images', string>>;

/**
 * Create (no id) or edit (id) a product. One form, one validation schema, shared with the API.
 * `renderDealEditor` (plugged in by the page) adds the "Offer" section; without it the offer is left as it is.
 */
export function ProductEditor({ productId, renderDealEditor }: { productId?: string; renderDealEditor?: RenderDealEditor }) {
  const t = useTranslations('products.editor');
  const router = useRouter();
  const product = useProduct(productId);
  const save = useSaveProduct(productId);
  const redetect = useDetectBrandStyle(productId ?? '');
  const tp = useTranslations('products.photos');
  const images = product.data?.images;
  const initialPhotos = useMemo(
    () => images && [...images].sort((a, b) => a.position - b.position).map((i) => ({ id: i.id, previewUrl: i.thumbUrl, width: i.width, height: i.height })),
    [images],
  );
  const photos = usePhotoUploads(initialPhotos, PHOTO_UPLOADS);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  // The price as typed (null = untouched: the saved price), so the offer is checked against it live.
  const [typedPrice, setTypedPrice] = useState<string | null>(null);
  // The offer Save sends (null draft = untouched: the saved offer).
  const [offerDraft, setOfferDraft] = useState<OfferDraft | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  if (productId && product.isError) {
    return <NotFound message={t('notFound')} back={t('back')} />;
  }
  if (productId && !product.data) return <p className="text-ink-muted">…</p>;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    setSavedAt(null);
    if (photos.isUploading) {
      setFormError(t('waitForUploads'));
      return;
    }
    // The deal editor already shows why its offer can't be saved yet.
    if (offerDraft?.problem) return;
    const form = new FormData(event.currentTarget);
    const parsed = CreateProductInput.safeParse({
      name: form.get('name'),
      brand: form.get('brand'),
      description: form.get('description') ?? '',
      priceCents: parsePriceInput(String(form.get('price') ?? '')),
      tiktokProductId: String(form.get('tiktokProductId') ?? ''),
      ...(renderDealEditor ? { offer: offerDraft ? offerDraft.offer : (product.data?.offer ?? null) } : {}),
      images: photos.toRefs(),
    });
    if (!parsed.success) {
      const next: FieldErrors = {};
      for (const issue of parsed.error.issues) next[issue.path[0] as keyof FieldErrors] ??= issue.message;
      setErrors(next);
      return;
    }
    setErrors({});
    try {
      const coverBefore = product.data?.images[0]?.id;
      const saved = await save.mutateAsync(parsed.data);
      // A new cover photo can change the look; refresh a detected style (never the user's own edits).
      if (productId && saved.images[0]?.id !== coverBefore && saved.brandStyle?.source !== 'edited') redetect.mutate(true);
      if (productId) setSavedAt(Date.now());
      else router.replace(`/products/${saved.id}`);
    } catch (error) {
      // An offer that doesn't fit the price is reported next to the offer.
      if (error instanceof ApiError && error.details?.field === 'offer') setErrors({ offer: error.message });
      else setFormError(error instanceof ApiError ? error.message : String(error));
    }
  }

  /** Pre-fills the (uncontrolled) fields with what was read from a shop page; unknown fields stay as they are. */
  /** Answers how many link photos were added to the photos. */
  function fillFromShopPage(draft: ProductDetailsDraftDto): number {
    const form = formRef.current;
    if (!form) return 0;
    const values: Record<string, string | null> = {
      name: draft.name,
      brand: draft.brand,
      description: draft.description,
      price: draft.priceCents === null ? null : priceInputValue(draft.priceCents),
      tiktokProductId: draft.tiktokProductId,
    };
    for (const [field, value] of Object.entries(values)) {
      const element = form.elements.namedItem(field);
      if (value !== null && (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement)) element.value = value;
    }
    if (draft.priceCents !== null) setTypedPrice(priceInputValue(draft.priceCents));
    setErrors({});
    setSavedAt(null);
    return draft.photos.filter((photo) =>
      photos.addUploaded({ uploadKey: photo.uploadKey, previewUrl: photo.url, width: photo.width, height: photo.height }),
    ).length;
  }

  const detail = product.data;
  const typedCents = typedPrice === null ? null : parsePriceInput(typedPrice);
  const standardPrice = typedPrice === null ? (detail?.priceCents ?? null) : typedCents !== null && !Number.isNaN(typedCents) ? typedCents : null;
  return (
    <div className="flex max-w-3xl flex-col gap-8">
      <Link href="/products" className="inline-flex items-center gap-1.5 self-start text-sm text-ink-muted hover:text-ink">
        <ArrowLeft aria-hidden className="size-4" />
        {t('back')}
      </Link>
      <div className="flex items-start justify-between gap-4">
        <h1 className="font-display text-[2.25rem] leading-[1.05] font-semibold tracking-[-0.02em]">
          {detail ? detail.name : t('newTitle')}
        </h1>
        {detail ? <FavoriteButton id={detail.id} favorite={detail.favorite} className="shrink-0" /> : null}
      </div>

      <ShopPageImport defaultOpen={!productId} onRead={fillFromShopPage} />

      <form ref={formRef} noValidate onSubmit={onSubmit} className="flex flex-col gap-8">
        <FormError message={formError} />
        <PhotoGrid photos={photos} t={tp} />
        {errors.images ? <p className="-mt-6 text-sm text-danger">{errors.images}</p> : null}

        <div className="grid gap-5 sm:grid-cols-2">
          <TextField name="name" label={t('name')} placeholder={t('namePlaceholder')} defaultValue={detail?.name} error={errors.name} />
          <TextField name="brand" label={t('brand')} placeholder={t('brandPlaceholder')} defaultValue={detail?.brand} error={errors.brand} />
        </div>
        <TextAreaField
          name="description"
          label={t('description')}
          labelNote={t('descriptionOptional')}
          hint={t('descriptionHint')}
          defaultValue={detail?.description ?? ''}
          error={errors.description}
        />
        <div className="grid gap-5 sm:grid-cols-2">
          <TextField
            name="price"
            label={t('price')}
            placeholder={t('pricePlaceholder')}
            hint={t('priceHint')}
            inputMode="decimal"
            defaultValue={priceInputValue(detail?.priceCents)}
            onChange={(e) => setTypedPrice(e.target.value)}
            error={errors.priceCents}
          />
          <TextField
            name="tiktokProductId"
            label={t('tiktokProductId')}
            placeholder={t('tiktokProductIdPlaceholder')}
            hint={t('tiktokProductIdHint')}
            inputMode="numeric"
            defaultValue={detail?.tiktokProductId ?? ''}
            error={errors.tiktokProductId}
          />
        </div>

        {renderDealEditor ? (
          <ProductOffer
            productId={productId ?? null}
            saved={detail?.offer ?? null}
            standardPriceCents={standardPrice}
            value={offerDraft ?? { offer: detail?.offer ?? null, problem: null }}
            onChange={(draft) => {
              setOfferDraft(draft);
              setErrors(({ offer: _, ...rest }) => rest);
            }}
            error={errors.offer}
            renderDealEditor={renderDealEditor}
          />
        ) : null}

        <div className="flex flex-wrap items-center gap-4 border-t border-line pt-6">
          <Button type="submit" size="lg" disabled={save.isPending || photos.isUploading}>
            {save.isPending ? t(productId ? 'saving' : 'creating') : t(productId ? 'save' : 'create')}
          </Button>
          {savedAt ? (
            <p role="status" className="text-sm text-cyc">
              {t('saved')}
            </p>
          ) : null}
          {productId ? <DeleteProduct productId={productId} /> : null}
        </div>
      </form>
      {detail ? <HouseStyle product={detail} /> : null}
    </div>
  );
}

function DeleteProduct({ productId }: { productId: string }) {
  const t = useTranslations('products.editor');
  const router = useRouter();
  const remove = useDeleteProduct();
  const [confirming, setConfirming] = useState(false);

  if (!confirming) {
    return (
      <Button type="button" variant="ghost" className="ml-auto text-danger hover:text-danger" onClick={() => setConfirming(true)}>
        {t('delete')}
      </Button>
    );
  }
  return (
    <div className="ml-auto flex flex-wrap items-center gap-2">
      <p className="text-sm text-ink-muted">{t('deleteWarning')}</p>
      <Button type="button" variant="secondary" size="sm" onClick={() => setConfirming(false)}>
        {t('cancel')}
      </Button>
      <Button
        type="button"
        size="sm"
        className="bg-danger hover:bg-danger/90"
        disabled={remove.isPending}
        onClick={async () => {
          await remove.mutateAsync(productId);
          router.replace('/products');
        }}
      >
        {t('confirmDelete')}
      </Button>
    </div>
  );
}

function NotFound({ message, back }: { message: string; back: string }) {
  return (
    <div className="flex flex-col items-start gap-4">
      <p className="text-ink-muted">{message}</p>
      <Button asChild variant="secondary" size="sm">
        <Link href="/products">{back}</Link>
      </Button>
    </div>
  );
}
