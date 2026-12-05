'use client';

import { AlertTriangle, ImagePlus, Loader2, Star, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { uploadToSignedUrl } from './api-client';
import { cn } from './cn';

/** A photo the user already saved (id) or one being uploaded straight to storage (uploadKey once ready). */
export type PhotoSlot =
  | { key: string; kind: 'existing'; id: string; previewUrl: string; width?: number; height?: number }
  | {
      key: string;
      kind: 'upload';
      previewUrl: string;
      status: 'uploading' | 'ready' | 'error';
      uploadKey?: string;
      width?: number;
      height?: number;
    };

export type RejectedFile = { name: string; reason: 'wrongType' | 'tooLarge' | 'tooMany' };

/** What a save request sends: the ordered list of kept photo ids and new upload keys. */
export type PhotoRef = { id: string } | { uploadKey: string };

export interface PhotoUploadConfig {
  max: number;
  allowedTypes: readonly string[];
  maxBytes: number;
  /** Asks the owning module's API for a signed upload URL. */
  requestTicket: (file: File) => Promise<{ url: string; method: string; headers: Record<string, string>; uploadKey: string }>;
}

export interface InitialPhoto {
  id: string;
  previewUrl: string;
  width?: number;
  height?: number;
}

/**
 * Photo list state for a form: uploads start as soon as files are picked (straight to storage via a
 * signed URL), so saving afterwards is instant. Position 0 is the cover / main photo.
 */
export function usePhotoUploads(initial: readonly InitialPhoto[] | undefined, config: PhotoUploadConfig) {
  const [slots, setSlots] = useState<PhotoSlot[]>([]);
  const objectUrls = useRef<string[]>([]);
  const configRef = useRef(config);
  configRef.current = config;
  const slotsRef = useRef(slots);
  slotsRef.current = slots;

  useEffect(() => {
    if (initial) setSlots(initial.map((photo) => ({ key: photo.id, kind: 'existing', ...photo })));
  }, [initial]);

  useEffect(() => () => objectUrls.current.forEach((url) => URL.revokeObjectURL(url)), []);

  const update = useCallback((key: string, patch: Partial<Extract<PhotoSlot, { kind: 'upload' }>>) => {
    setSlots((current) => current.map((slot) => (slot.key === key && slot.kind === 'upload' ? { ...slot, ...patch } : slot)));
  }, []);

  const addFiles = useCallback(
    (files: File[], freeSlots: number): RejectedFile[] => {
      const { allowedTypes, maxBytes, requestTicket } = configRef.current;
      const rejected: RejectedFile[] = [];
      const accepted: File[] = [];
      for (const file of files) {
        if (!allowedTypes.includes(file.type)) rejected.push({ name: file.name, reason: 'wrongType' });
        else if (file.size > maxBytes) rejected.push({ name: file.name, reason: 'tooLarge' });
        else if (accepted.length >= freeSlots) rejected.push({ name: file.name, reason: 'tooMany' });
        else accepted.push(file);
      }

      const added = accepted.map((file) => {
        const previewUrl = URL.createObjectURL(file);
        objectUrls.current.push(previewUrl);
        return { file, slot: { key: crypto.randomUUID(), kind: 'upload', previewUrl, status: 'uploading' } as const };
      });
      setSlots((current) => [...current, ...added.map((a) => a.slot)]);

      for (const { file, slot } of added) {
        // Pixel size for quality hints; the server checks it again on save.
        void createImageBitmap(file)
          .then((bitmap) => {
            update(slot.key, { width: bitmap.width, height: bitmap.height });
            bitmap.close();
          })
          .catch(() => undefined);
        requestTicket(file)
          .then(async (ticket) => {
            await uploadToSignedUrl(ticket, file);
            update(slot.key, { status: 'ready', uploadKey: ticket.uploadKey });
          })
          .catch(() => update(slot.key, { status: 'error' }));
      }
      return rejected;
    },
    [update],
  );

  /** Adds a photo the server already stored as the user's upload (e.g. read from a shop link). False when full or already added. */
  const addUploaded = useCallback((photo: { uploadKey: string; previewUrl: string; width?: number; height?: number }): boolean => {
    const current = slotsRef.current;
    if (current.length >= configRef.current.max || current.some((s) => s.kind === 'upload' && s.uploadKey === photo.uploadKey)) return false;
    const slot: PhotoSlot = { key: crypto.randomUUID(), kind: 'upload', status: 'ready', ...photo };
    slotsRef.current = [...current, slot];
    setSlots((latest) => [...latest, slot]);
    return true;
  }, []);

  const remove = useCallback((key: string) => setSlots((current) => current.filter((s) => s.key !== key)), []);

  const makeCover = useCallback(
    (key: string) =>
      setSlots((current) => {
        const slot = current.find((s) => s.key === key);
        return slot ? [slot, ...current.filter((s) => s.key !== key)] : current;
      }),
    [],
  );

  const isUploading = slots.some((s) => s.kind === 'upload' && s.status === 'uploading');
  const hasFailed = slots.some((s) => s.kind === 'upload' && s.status === 'error');

  /** Photo list for the save request, in display order (failed or unfinished uploads left out). */
  const toRefs = (): PhotoRef[] =>
    slots.flatMap((slot): PhotoRef[] => {
      if (slot.kind === 'existing') return [{ id: slot.id }];
      return slot.status === 'ready' && slot.uploadKey ? [{ uploadKey: slot.uploadKey }] : [];
    });

  return { slots, max: config.max, accept: config.allowedTypes.join(','), freeSlots: config.max - slots.length, addFiles, addUploaded, remove, makeCover, isUploading, hasFailed, toRefs };
}

export type PhotoUploads = ReturnType<typeof usePhotoUploads>;

/** Message keys the grid reads from the owning module's `photos` messages (next-intl `t`). */
export type PhotoGridText =
  | 'title'
  | 'hint'
  | 'add'
  | 'dropHint'
  | 'cover'
  | 'makeCover'
  | 'remove'
  | 'uploading'
  | 'uploadFailed'
  | 'tooMany'
  | 'wrongType'
  | 'tooLarge';
export type PhotoGridTranslate = (key: PhotoGridText, values?: { name: string }) => string;

/**
 * Square photo slots, the first one is the cover. Files can be picked or dropped anywhere on the grid.
 * `emptySlots` = how many empty "add" tiles to show (default: all free ones).
 * `slotWarning` puts a short warning on a photo (e.g. "small photo").
 */
export function PhotoGrid({
  photos,
  t,
  hint,
  emptySlots,
  slotWarning,
}: {
  photos: PhotoUploads;
  t: PhotoGridTranslate;
  /** Replaces the `hint` message (e.g. with a live counter). */
  hint?: ReactNode;
  emptySlots?: number;
  slotWarning?: (slot: PhotoSlot) => string | null;
}) {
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

  const empties = Math.max(0, Math.min(photos.freeSlots, emptySlots ?? photos.freeSlots));

  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="text-sm font-medium">{t('title')}</legend>
      <div className="-mt-1 text-sm text-ink-muted">{hint ?? t('hint')}</div>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={cn('grid grid-cols-2 gap-3 rounded-[var(--radius-panel)] p-1 sm:grid-cols-4', dragging && 'bg-cyc-soft ring-2 ring-cyc')}
      >
        {photos.slots.map((slot, index) => (
          <FilledSlot key={slot.key} slot={slot} isCover={index === 0} photos={photos} t={t} warning={slotWarning?.(slot) ?? null} />
        ))}
        {Array.from({ length: empties }, (_, i) => (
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
        accept={photos.accept}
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
            <li key={`${r.name}-${i}`}>
              {r.reason === 'tooMany' ? t('tooMany') : t(r.reason, { name: r.name })}
            </li>
          ))}
        </ul>
      ) : null}
    </fieldset>
  );
}

function FilledSlot({
  slot,
  isCover,
  photos,
  t,
  warning,
}: {
  slot: PhotoSlot;
  isCover: boolean;
  photos: PhotoUploads;
  t: PhotoGridTranslate;
  warning: string | null;
}) {
  const uploading = slot.kind === 'upload' && slot.status === 'uploading';
  const failed = slot.kind === 'upload' && slot.status === 'error';

  return (
    <div className="group relative aspect-square overflow-hidden rounded-[var(--radius-control)] bg-backdrop ring-1 ring-line">
      {/* Plain img: signed and blob URLs change per session and are not worth optimising. */}
      <img src={slot.previewUrl} alt="" className={cn('size-full object-cover', (uploading || failed) && 'opacity-50')} />

      {isCover ? (
        <span className="absolute top-2 left-2 rounded-full bg-surface/95 px-2 py-0.5 text-xs font-medium">{t('cover')}</span>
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
      ) : failed ? (
        <span role="alert" className="absolute inset-x-0 bottom-0 bg-danger-soft px-2 py-1.5 text-xs text-danger">
          {t('uploadFailed')}
        </span>
      ) : warning ? (
        <span className="absolute inset-x-0 bottom-0 flex items-center gap-1 bg-surface/95 px-2 py-1.5 text-xs text-ink">
          <AlertTriangle aria-hidden className="size-3.5 shrink-0 text-[#B45309]" />
          {warning}
        </span>
      ) : null}
    </div>
  );
}
