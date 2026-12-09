'use client';

import { AlertCircle, Layers, Loader2, X } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, cn } from '@ellie/ui';
import type { GenerationItemDto, GenerationJobDto } from '../contracts';
import { newestVersion } from './adjust-panel';
import { StageItem } from './generation-results';
import { JobCost } from './job-cost';
import { useCancelGeneration, useLiveGeneration } from './use-generation';

const DONE = new Set(['succeeded', 'failed', 'cancelled']);

/** Live batch progress: counts, a progress bar, cancel, and results as they arrive. */
export function BulkProgress({ jobId }: { jobId: string | null }) {
  const t = useTranslations('generation.bulk.progress');
  const { job, connection } = useLiveGeneration(jobId);
  const cancel = useCancelGeneration();
  const [openId, setOpenId] = useState<string | null>(null);

  const counts = useMemo(() => {
    const c = { succeeded: 0, failed: 0, cancelled: 0, running: 0, waiting: 0 };
    for (const item of job?.items ?? []) {
      if (item.status === 'succeeded') c.succeeded++;
      else if (item.status === 'failed') c.failed++;
      else if (item.status === 'cancelled') c.cancelled++;
      else if (item.status === 'queued') c.waiting++;
      else c.running++;
    }
    return c;
  }, [job]);

  if (!job) {
    return (
      <section className="flex h-full flex-col items-center justify-center gap-3 text-center">
        <Layers aria-hidden className="size-8 text-ink-muted" />
        <h2 className="font-display text-2xl font-semibold">{t('emptyTitle')}</h2>
        <p className="max-w-sm text-ink-muted">{t('empty')}</p>
      </section>
    );
  }

  const total = job.items.length;
  const finished = counts.succeeded + counts.failed + counts.cancelled;
  const percent = total ? Math.round((finished / total) * 100) : 0;
  const failures = job.items.filter((i) => i.status === 'failed');
  const reasons = [...new Set(failures.map((i) => i.error?.message).filter(Boolean))];

  return (
    <section aria-labelledby="bulk-progress" className="flex h-full min-h-0 flex-col gap-5">
      <div className="flex items-center justify-between gap-4">
        <h2 id="bulk-progress" className="font-display text-xl font-semibold">
          {finished === total ? t('finished') : t('title')}
        </h2>
        {counts.waiting > 0 ? (
          <Button variant="ghost" size="sm" disabled={cancel.isPending} onClick={() => cancel.mutate(job.id)}>
            {t('cancel', { count: counts.waiting })}
          </Button>
        ) : null}
      </div>

      <div className="flex flex-col gap-2">
        <div
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={finished}
          aria-label={t('title')}
          className="h-2.5 overflow-hidden rounded-full bg-line"
        >
          <div className="h-full rounded-full bg-cyc transition-[width] duration-500" style={{ width: `${percent}%` }} />
        </div>
        <p className="text-sm text-ink-muted tabular-nums">
          {t('summary', { done: counts.succeeded, total, running: counts.running, waiting: counts.waiting })}
          {counts.failed > 0 ? ` · ${t('failed', { count: counts.failed })}` : ''}
          {counts.cancelled > 0 ? ` · ${t('cancelled', { count: counts.cancelled })}` : ''}
        </p>
        <JobCost job={job} className="text-sm text-ink-muted tabular-nums" />
        {connection === 'reconnecting' ? <p className="text-xs text-ink-muted">{t('reconnecting')}</p> : null}
        {job.delivery === 'batch' && finished < total ? <p className="text-xs text-ink-muted">{t('batchNote')}</p> : null}
        {reasons.length > 0 ? (
          <ul className="flex flex-col gap-1 text-sm text-danger">
            {reasons.map((reason) => (
              <li key={reason} className="flex gap-2">
                <AlertCircle aria-hidden className="mt-0.5 size-4 shrink-0" />
                {reason}
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      <ul className="grid min-h-0 flex-1 auto-rows-min grid-cols-3 gap-2 overflow-y-auto pr-1 sm:grid-cols-5 xl:grid-cols-7">
        {job.items.map((item) => (
          <li key={item.id}>
            <Thumb item={item} onOpen={() => setOpenId(item.id)} label={t('openImage', { index: item.index + 1 })} />
          </li>
        ))}
      </ul>

      <ImageDialog job={job} item={job.items.find((i) => i.id === openId) ?? null} onClose={() => setOpenId(null)} />

      {finished === total && counts.succeeded > 0 ? (
        <Button asChild variant="secondary" className="self-start">
          <Link href="/media">{t('openMedia')}</Link>
        </Button>
      ) : null}
    </section>
  );
}

/** One image large, with its versions and "Adjust" (native modal dialog: focus trap and Esc for free). */
function ImageDialog({ job, item, onClose }: { job: GenerationJobDto; item: GenerationItemDto | null; onClose: () => void }) {
  const t = useTranslations('generation.bulk.progress');
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (item && !dialog.open) dialog.showModal();
    if (!item && dialog.open) dialog.close();
  }, [item]);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-label={item ? t('openImage', { index: item.index + 1 }) : undefined}
      className="m-auto h-[min(90vh,52rem)] w-[min(94vw,36rem)] rounded-[var(--radius-panel)] bg-backdrop p-4 text-ink shadow-xl backdrop:bg-black/50"
    >
      {item ? (
        <div className="flex h-full flex-col gap-3">
          <div className="flex justify-end">
            <button type="button" onClick={() => ref.current?.close()} aria-label={t('closeImage')} className="grid size-9 place-items-center rounded-full ring-1 ring-line hover:bg-surface">
              <X aria-hidden className="size-4" />
            </button>
          </div>
          <StageItem job={job} item={item} ratio={RATIO[job.aspectRatio] ?? 9 / 16} />
        </div>
      ) : null}
    </dialog>
  );
}

const RATIO: Record<string, number> = { '9:16': 9 / 16, '3:4': 3 / 4, '4:5': 4 / 5, '1:1': 1, '16:9': 16 / 9 };

function Thumb({ item: original, onOpen, label }: { item: GenerationItemDto; onOpen: () => void; label: string }) {
  const item = newestVersion(original);
  const content = (
    <>
      {item.image ? (
        <img src={item.image.thumbUrl} alt="" loading="lazy" decoding="async" className="size-full object-cover" />
      ) : item.status === 'failed' ? (
        <AlertCircle aria-label="Failed" className="size-4 text-danger" />
      ) : DONE.has(item.status) ? null : item.status === 'queued' ? (
        <span aria-hidden className="size-1.5 rounded-full bg-ink-muted/40" />
      ) : (
        <Loader2 aria-label="Generating" className="size-4 animate-spin text-cyc" />
      )}
      {original.versions.length > 0 ? (
        <span className="absolute top-1 right-1 rounded-full bg-surface/90 px-1.5 text-[0.65rem] font-semibold tabular-nums ring-1 ring-line">
          v{original.versions.length + 1}
        </span>
      ) : null}
    </>
  );
  const className = cn('relative grid aspect-[9/16] w-full place-items-center overflow-hidden rounded-md bg-surface ring-1 ring-line');
  return original.image ? (
    <button type="button" onClick={onOpen} aria-label={label} className={cn(className, 'hover:ring-2 hover:ring-cyc focus-visible:ring-2 focus-visible:ring-cyc focus-visible:outline-none')}>
      {content}
    </button>
  ) : (
    <div className={className}>{content}</div>
  );
}
