'use client';

import { Download, PenLine, X } from 'lucide-react';
import Link from 'next/link';
import { useFormatter, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@ellie/ui';
import { useDeleteMedia, useMediaDetail } from './use-media';

/** Side panel with the 1024px preview and actions. Esc or the backdrop closes it. */
export function MediaDetail({ assetId, onClose }: { assetId: string | null; onClose: () => void }) {
  const t = useTranslations('media.detail');
  const format = useFormatter();
  const detail = useMediaDetail(assetId);
  const remove = useDeleteMedia();
  const [confirming, setConfirming] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (assetId && !el.open) el.showModal();
    if (!assetId && el.open) el.close();
    setConfirming(false);
  }, [assetId]);

  const asset = detail.data;
  return (
    <dialog
      ref={dialog}
      onClose={onClose}
      onClick={(e) => e.target === dialog.current && onClose()}
      className="m-0 ml-auto h-dvh max-h-none w-full max-w-xl bg-surface p-0 backdrop:bg-ink/50"
    >
      <div className="flex h-full flex-col gap-5 overflow-y-auto p-6">
        <div className="flex items-center justify-between">
          <p className="text-sm text-ink-muted">{asset ? t('created', { date: format.dateTime(new Date(asset.createdAt), { dateStyle: 'medium', timeStyle: 'short' }) }) : ''}</p>
          <button type="button" onClick={onClose} aria-label={t('close')} className="grid size-9 place-items-center rounded-full hover:bg-backdrop">
            <X aria-hidden className="size-5" />
          </button>
        </div>

        {asset ? (
          <>
            <img src={asset.previewUrl} alt="" className="mx-auto max-h-[62dvh] w-auto rounded-[var(--radius-panel)] ring-1 ring-line" />
            <div className="flex flex-wrap gap-2">
              <Button asChild>
                <a href={asset.downloadUrl}>
                  <Download aria-hidden className="size-4" />
                  {t('download')}
                </a>
              </Button>
              <Button asChild variant="secondary">
                <Link href={`/media/${asset.id}/edit`}>
                  <PenLine aria-hidden className="size-4" />
                  {t('editText')}
                </Link>
              </Button>
              {asset.edited ? (
                <Button asChild variant="ghost">
                  <a href={asset.originalDownloadUrl}>{t('downloadOriginal')}</a>
                </Button>
              ) : null}
            </div>
            <div className="mt-auto flex items-center gap-2 border-t border-line pt-4">
              {confirming ? (
                <>
                  <Button variant="secondary" size="sm" onClick={() => setConfirming(false)}>
                    {t('cancel')}
                  </Button>
                  <Button
                    size="sm"
                    className="bg-danger hover:bg-danger/90"
                    disabled={remove.isPending}
                    onClick={async () => {
                      await remove.mutateAsync([asset.id]);
                      onClose();
                    }}
                  >
                    {t('confirmDelete')}
                  </Button>
                </>
              ) : (
                <Button variant="ghost" size="sm" className="text-danger hover:text-danger" onClick={() => setConfirming(true)}>
                  {t('delete')}
                </Button>
              )}
            </div>
          </>
        ) : null}
      </div>
    </dialog>
  );
}
