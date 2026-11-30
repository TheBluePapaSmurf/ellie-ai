'use client';

import { AlertCircle, Download, Loader2, Maximize2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button, Frame916, cn } from '@ellie/ui';
import type { GenerationItemDto, GenerationJobDto } from '../contracts';
import { useCancelGeneration, useLiveGeneration, useRecentGenerations } from './use-generation';

const ASPECT_CLASS: Record<string, string> = {
  '9:16': 'aspect-[9/16]',
  '3:4': 'aspect-[3/4]',
  '4:5': 'aspect-[4/5]',
  '1:1': 'aspect-square',
  '16:9': 'aspect-[16/9]',
};

/** Live results of the current job, then earlier generations. */
export function GenerationResults({ jobId }: { jobId: string | null }) {
  const t = useTranslations('generation.results');
  const { job, connection } = useLiveGeneration(jobId);
  const recent = useRecentGenerations();
  const cancel = useCancelGeneration();
  const earlier = (recent.data ?? []).filter((j) => j.id !== jobId && j.items.some((i) => i.image));
  const hasWaiting = job?.items.some((i) => i.status === 'queued');

  return (
    <section aria-labelledby="results-title" className="flex flex-col gap-6 lg:sticky lg:top-24 lg:self-start">
      <div className="flex items-center justify-between gap-4">
        <h2 id="results-title" className="font-display text-xl font-semibold">
          {t('title')}
        </h2>
        {job && hasWaiting ? (
          <Button variant="ghost" size="sm" disabled={cancel.isPending} onClick={() => cancel.mutate(job.id)}>
            {t('cancel')}
          </Button>
        ) : null}
      </div>

      {connection === 'reconnecting' ? (
        <p role="status" className="text-sm text-ink-muted">
          {t('reconnecting')}
        </p>
      ) : null}

      {job ? (
        <ul className="grid grid-cols-2 gap-4">
          {job.items.map((item) => (
            <li key={item.id}>
              <ResultTile item={item} aspectRatio={job.aspectRatio} />
            </li>
          ))}
        </ul>
      ) : (
        <div className="flex items-center gap-5">
          <Frame916 guides className="w-24 shrink-0 bg-transparent" />
          <p className="max-w-xs text-sm text-ink-muted">{t('empty')}</p>
        </div>
      )}

      {earlier.length > 0 ? (
        <div className="flex flex-col gap-3 border-t border-line pt-6">
          <h3 className="text-sm font-medium text-ink-muted">{t('recent')}</h3>
          <ul className="grid grid-cols-4 gap-2">
            {earlier.flatMap((j: GenerationJobDto) =>
              j.items
                .filter((i) => i.image)
                .map((i) => (
                  <li key={i.id}>
                    <a href={i.image!.url} target="_blank" rel="noreferrer" className={cn('block overflow-hidden rounded-md bg-backdrop ring-1 ring-line', ASPECT_CLASS[j.aspectRatio] ?? 'aspect-square')}>
                      <img src={i.image!.thumbUrl} alt="" loading="lazy" className="size-full object-cover" />
                    </a>
                  </li>
                )),
            )}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

function ResultTile({ item, aspectRatio }: { item: GenerationItemDto; aspectRatio: string }) {
  const t = useTranslations('generation.results');
  const busy = !['succeeded', 'failed', 'cancelled'].includes(item.status);
  return (
    <figure className="flex flex-col gap-2">
      <div className={cn('relative overflow-hidden rounded-[var(--radius-panel)] bg-surface ring-1 ring-line', ASPECT_CLASS[aspectRatio] ?? 'aspect-square')}>
        {item.image ? (
          <img src={item.image.previewUrl} alt="" className="size-full object-cover" />
        ) : (
          <div className="flex size-full flex-col items-center justify-center gap-2 p-4 text-center text-sm text-ink-muted">
            {busy ? <Loader2 aria-hidden className="size-5 animate-spin text-cyc" /> : <AlertCircle aria-hidden className="size-5 text-danger" />}
            {item.error ? <span className="text-xs leading-snug">{item.error.message}</span> : null}
          </div>
        )}
      </div>
      <figcaption className="flex items-center justify-between gap-2 text-sm">
        <span className={cn(item.status === 'failed' ? 'text-danger' : 'text-ink-muted')} role="status">
          {t(`status.${item.status}`)}
        </span>
        {item.image ? (
          <span className="flex gap-1">
            <a href={item.image.url} target="_blank" rel="noreferrer" aria-label={t('open')} title={t('open')} className="grid size-8 place-items-center rounded-md text-ink-muted hover:bg-backdrop hover:text-ink">
              <Maximize2 aria-hidden className="size-4" />
            </a>
            <a href={item.image.url} download aria-label={t('download')} title={t('download')} className="grid size-8 place-items-center rounded-md text-ink-muted hover:bg-backdrop hover:text-ink">
              <Download aria-hidden className="size-4" />
            </a>
          </span>
        ) : null}
      </figcaption>
    </figure>
  );
}
