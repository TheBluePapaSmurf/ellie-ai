'use client';

import { AlertCircle, Loader2 } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useMemo } from 'react';
import { Button, Frame916, cn } from '@ellie/ui';
import type { GenerationItemDto } from '../contracts';
import { useCancelGeneration, useLiveGeneration } from './use-generation';

const DONE = new Set(['succeeded', 'failed', 'cancelled']);

/** Live batch progress: counts, a progress bar, cancel, and results as they arrive. */
export function BulkProgress({ jobId }: { jobId: string | null }) {
  const t = useTranslations('generation.bulk.progress');
  const { job, connection } = useLiveGeneration(jobId);
  const cancel = useCancelGeneration();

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
      <section className="flex items-center gap-5 lg:sticky lg:top-24 lg:self-start">
        <Frame916 guides className="w-24 shrink-0 bg-transparent" />
        <p className="max-w-xs text-sm text-ink-muted">{t('empty')}</p>
      </section>
    );
  }

  const total = job.items.length;
  const finished = counts.succeeded + counts.failed + counts.cancelled;
  const percent = total ? Math.round((finished / total) * 100) : 0;
  const failures = job.items.filter((i) => i.status === 'failed');
  const reasons = [...new Set(failures.map((i) => i.error?.message).filter(Boolean))];

  return (
    <section aria-labelledby="bulk-progress" className="flex flex-col gap-5 lg:sticky lg:top-24 lg:self-start">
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
        {connection === 'reconnecting' ? <p className="text-xs text-ink-muted">{t('reconnecting')}</p> : null}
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

      <ul className="grid max-h-[65dvh] grid-cols-4 gap-2 overflow-y-auto pr-1 sm:grid-cols-5">
        {job.items.map((item) => (
          <li key={item.id}>
            <Thumb item={item} />
          </li>
        ))}
      </ul>

      {finished === total && counts.succeeded > 0 ? (
        <Button asChild variant="secondary" className="self-start">
          <Link href="/media">{t('openMedia')}</Link>
        </Button>
      ) : null}
    </section>
  );
}

function Thumb({ item }: { item: GenerationItemDto }) {
  return (
    <div className={cn('relative grid aspect-[9/16] place-items-center overflow-hidden rounded-md bg-surface ring-1 ring-line')}>
      {item.image ? (
        <img src={item.image.thumbUrl} alt="" loading="lazy" decoding="async" className="size-full object-cover" />
      ) : item.status === 'failed' ? (
        <AlertCircle aria-label="Failed" className="size-4 text-danger" />
      ) : DONE.has(item.status) ? null : item.status === 'queued' ? (
        <span aria-hidden className="size-1.5 rounded-full bg-ink-muted/40" />
      ) : (
        <Loader2 aria-label="Generating" className="size-4 animate-spin text-cyc" />
      )}
    </div>
  );
}
