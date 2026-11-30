'use client';

import { ImagePlus, Loader2, Star, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRef, useState, type DragEvent } from 'react';
import { cn } from '@ellie/ui';
import { ALLOWED_IMAGE_TYPES, MAX_PRODUCT_IMAGES } from '../contracts';
import type { PhotoSlot, RejectedFile, usePhotoSlots } from './use-photo-slots';

type Slots = ReturnType<typeof usePhotoSlots>;

/** Four square slots: the first is the cover. Files can be picked or dropped anywhere on the panel. */
export function PhotoSlots({ photos }: { photos: Slots }) {
  const t = useTranslations('products.photos');
  const inputRef = useRef<HTMLInputElement>(null);
  const [rejections, setRejections] = useState<RejectedFile[]>([]);
  const [dragging, setDragging] = useState(false);

  const add = (files: FileList | null) => {
    if (!files) return;
    setRejections(photos.addFiles([...files], photos.freeSlots));
  };

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    add(event.dataTransfer.files);
  };

  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="text-sm font-medium">{t('title')}</legend>
      <p className="-mt-1 text-sm text-ink-muted">{t('hint')}</p>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={cn(
          'grid grid-cols-2 gap-3 rounded-[var(--radius-panel)] p-1 sm:grid-cols-4',
          dragging && 'bg-cyc-soft ring-2 ring-cyc',
        )}
      >
        {photos.slots.map((slot, index) => (
          <FilledSlot key={slot.key} slot={slot} isCover={index === 0} photos={photos} />
        ))}
        {Array.from({ length: Math.max(0, MAX_PRODUCT_IMAGES - photos.slots.length) }, (_, i) => (
          <button
            key={`empty-${i}`}
            type="button"
            onClick={() => inputRef.current?.click()}
            className="flex aspect-square flex-col items-center justify-center gap-1.5 rounded-[var(--radius-control)] border border-dashed border-ink-muted/40 text-sm text-ink-muted transition-colors hover:border-cyc hover:text-cyc"
          >
            {i === 0 ? (
              <>
                <ImagePlus aria-hidden className="size-5" />
                <span className="font-medium">{t('add')}</span>
                <span className="text-xs">{t('dropHint')}</span>
              </>
            ) : (
              <span className="sr-only">{t('add')}</span>
            )}
          </button>
        ))}
      </div>

      <input
        ref={inputRef}
        type="file"
        multiple
        accept={ALLOWED_IMAGE_TYPES.join(',')}
        className="sr-only"
        tabIndex={-1}
        onChange={(event) => {
          add(event.target.files);
          event.target.value = '';
        }}
      />

      {rejections.length > 0 ? (
        <ul role="alert" className="flex flex-col gap-1 text-sm text-danger">
          {rejections.map((r, i) => (
            <li key={`${r.name}-${i}`}>{r.reason === 'tooMany' ? t('tooMany') : t(r.reason, { name: r.name })}</li>
          ))}
        </ul>
      ) : null}
    </fieldset>
  );
}

function FilledSlot({ slot, isCover, photos }: { slot: PhotoSlot; isCover: boolean; photos: Slots }) {
  const t = useTranslations('products.photos');
  const uploading = slot.kind === 'upload' && slot.status === 'uploading';
  const failed = slot.kind === 'upload' && slot.status === 'error';

  return (
    <div className="group relative aspect-square overflow-hidden rounded-[var(--radius-control)] bg-backdrop ring-1 ring-line">
      {/* Plain img: signed and blob URLs change per session and are not worth optimising. */}
      <img src={slot.previewUrl} alt="" className={cn('size-full object-cover', (uploading || failed) && 'opacity-50')} />

      {isCover ? (
        <span className="absolute top-2 left-2 rounded-full bg-surface/95 px-2 py-0.5 text-xs font-medium">
          {t('cover')}
        </span>
      ) : (
        <button
          type="button"
          onClick={() => photos.makeCover(slot.key)}
          aria-label={t('makeCover')}
          title={t('makeCover')}
          className="absolute top-2 left-2 grid size-7 place-items-center rounded-full bg-surface/95 text-ink-muted opacity-0 transition-opacity group-hover:opacity-100 hover:text-ink focus-visible:opacity-100"
        >
          <Star aria-hidden className="size-3.5" />
        </button>
      )}

      <button
        type="button"
        onClick={() => photos.remove(slot.key)}
        aria-label={t('remove')}
        title={t('remove')}
        className="absolute top-2 right-2 grid size-7 place-items-center rounded-full bg-surface/95 text-ink-muted hover:text-danger"
      >
        <X aria-hidden className="size-4" />
      </button>

      {uploading ? (
        <span className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-1.5 bg-surface/90 py-1.5 text-xs">
          <Loader2 aria-hidden className="size-3.5 animate-spin" />
          {t('uploading')}
        </span>
      ) : null}
      {failed ? (
        <span role="alert" className="absolute inset-x-0 bottom-0 bg-danger-soft px-2 py-1.5 text-xs text-danger">
          {t('uploadFailed')}
        </span>
      ) : null}
    </div>
  );
}
