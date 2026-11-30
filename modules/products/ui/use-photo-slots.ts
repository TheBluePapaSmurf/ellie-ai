'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { uploadToSignedUrl } from '@ellie/ui';
import {
  ALLOWED_IMAGE_TYPES,
  MAX_IMAGE_BYTES,
  MAX_PRODUCT_IMAGES,
  type ImageRef,
  type ProductImageDto,
} from '../contracts';
import { requestUploadTicket } from './use-products';

export type PhotoSlot =
  | { key: string; kind: 'existing'; id: string; previewUrl: string }
  | {
      key: string;
      kind: 'upload';
      previewUrl: string;
      status: 'uploading' | 'ready' | 'error';
      uploadKey?: string;
    };

export type RejectedFile = { name: string; reason: 'wrongType' | 'tooLarge' | 'tooMany' };

/**
 * State for the photo slots of the product editor: uploads start as soon as files are picked
 * (straight to storage via a signed URL), so saving the product is instant afterwards.
 */
export function usePhotoSlots(initial: ProductImageDto[] | undefined) {
  const [slots, setSlots] = useState<PhotoSlot[]>([]);
  const objectUrls = useRef<string[]>([]);

  useEffect(() => {
    if (initial) {
      setSlots(
        [...initial]
          .sort((a, b) => a.position - b.position)
          .map((image) => ({ key: image.id, kind: 'existing', id: image.id, previewUrl: image.thumbUrl })),
      );
    }
  }, [initial]);

  useEffect(() => () => objectUrls.current.forEach((url) => URL.revokeObjectURL(url)), []);

  const update = useCallback((key: string, patch: Partial<Extract<PhotoSlot, { kind: 'upload' }>>) => {
    setSlots((current) =>
      current.map((slot) => (slot.key === key && slot.kind === 'upload' ? { ...slot, ...patch } : slot)),
    );
  }, []);

  const addFiles = useCallback(
    (files: File[], freeSlots: number): RejectedFile[] => {
      const rejected: RejectedFile[] = [];
      const accepted: File[] = [];
      for (const file of files) {
        if (!(ALLOWED_IMAGE_TYPES as readonly string[]).includes(file.type)) {
          rejected.push({ name: file.name, reason: 'wrongType' });
        } else if (file.size > MAX_IMAGE_BYTES) {
          rejected.push({ name: file.name, reason: 'tooLarge' });
        } else if (accepted.length >= freeSlots) {
          rejected.push({ name: file.name, reason: 'tooMany' });
        } else {
          accepted.push(file);
        }
      }

      const added = accepted.map((file) => {
        const previewUrl = URL.createObjectURL(file);
        objectUrls.current.push(previewUrl);
        return { file, slot: { key: crypto.randomUUID(), kind: 'upload', previewUrl, status: 'uploading' } as const };
      });
      setSlots((current) => [...current, ...added.map((a) => a.slot)]);

      for (const { file, slot } of added) {
        requestUploadTicket(file)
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

  /** Image list for the save request, in display order. */
  const toImageRefs = (): ImageRef[] =>
    slots.flatMap((slot): ImageRef[] => {
      if (slot.kind === 'existing') return [{ id: slot.id }];
      return slot.status === 'ready' && slot.uploadKey ? [{ uploadKey: slot.uploadKey }] : [];
    });

  return {
    slots,
    freeSlots: MAX_PRODUCT_IMAGES - slots.length,
    addFiles,
    remove,
    makeCover,
    isUploading,
    hasFailed,
    toImageRefs,
  };
}
