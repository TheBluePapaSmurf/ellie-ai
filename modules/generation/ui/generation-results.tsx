'use client';

import { AlertCircle, Download, Hourglass, ImageIcon, Loader2, Maximize2, PenLine, Wand2 } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { Button, cn } from '@ellie/ui';
import type { GenerationItemDto, GenerationJobDto } from '../contracts';
import { AdjustPanel, VersionSwitcher, findShown, newestVersion } from './adjust-panel';
import { JobCost } from './job-cost';
import { useCancelGeneration, useLiveGeneration, useRecentGenerations } from './use-generation';

const RATIO: Record<string, number> = { '9:16': 9 / 16, '3:4': 3 / 4, '4:5': 4 / 5, '1:1': 1, '16:9': 16 / 9 };

/**
 * The Studio stage: the current generation, as large as the space allows. Before anything is
 * started it shows the latest single-image job, so a reload doesn't empty the screen.
 */
export function GenerationResults({ jobId, fallbackType = 'single', empty }: { jobId: string | null; fallbackType?: GenerationJobDto['type']; empty?: ReactNode }) {
  const t = useTranslations('generation.results');
  const recent = useRecentGenerations();
  const shownId = jobId ?? recent.data?.find((j) => j.type === fallbackType)?.id ?? null;
  const { job, connection } = useLiveGeneration(shownId);
  const cancel = useCancelGeneration();
  const hasWaiting = job?.items.some((i) => i.status === 'queued' || i.status === 'blocked');

  if (!job) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
        {recent.isPending && !jobId ? (
          <Loader2 aria-label={t('loading')} className="size-5 animate-spin text-cyc" />
        ) : (
          (empty ?? (
            <>
              <ImageIcon aria-hidden className="size-8 text-ink-muted" />
              <h2 className="font-display text-2xl font-semibold">{t('emptyTitle')}</h2>
              <p className="max-w-sm text-ink-muted">{t('empty')}</p>
            </>
          ))
        )}
      </div>
    );
  }

  const ratio = RATIO[job.aspectRatio] ?? 1;
  return (
    <section aria-label={t('title')} className="flex h-full flex-col gap-3">
      {connection === 'reconnecting' || (job && hasWaiting) ? (
        <div className="flex items-center justify-end gap-3 text-sm">
          {connection === 'reconnecting' ? (
            <span role="status" className="text-ink-muted">
              {t('reconnecting')}
            </span>
          ) : null}
          {hasWaiting ? (
            <Button variant="ghost" size="sm" disabled={cancel.isPending} onClick={() => cancel.mutate(job.id)}>
              {t('cancel')}
            </Button>
          ) : null}
        </div>
      ) : null}
      <ul className="grid min-h-[50vh] flex-1 gap-4 lg:min-h-0" style={{ gridTemplateColumns: `repeat(${job.items.length}, minmax(0, 1fr))` }}>
        {job.items.map((item) => (
          <li key={item.id} className="flex min-h-0 flex-col gap-2">
            {job.type === 'carousel' ? (
              <span className="text-center text-xs font-semibold tracking-wide text-ink-muted uppercase">{t(`slides.${item.index}`)}</span>
            ) : null}
            <StageItem job={job} item={item} ratio={ratio} />
          </li>
        ))}
      </ul>
      <JobCost job={job} />
    </section>
  );
}

/** One result with its versions and the "Adjust" panel. */
export function StageItem({ job, item, ratio }: { job: GenerationJobDto; item: GenerationItemDto; ratio: number }) {
  const [shownId, setShownId] = useState<string | null>(null);
  const [adjusting, setAdjusting] = useState(false);
  // A new version (just requested) is shown at once.
  const newest = newestVersion(item).id;
  useEffect(() => setShownId(null), [newest]);
  const shown = findShown(item, shownId);
  return (
    <>
      <div className="min-h-0 flex-1 [container-type:size]">
        <StageImage item={shown} index={item.index} ratio={ratio} delivery={job.delivery} onAdjust={item.revisionsLeft > 0 || item.versions.length > 0 ? () => setAdjusting((open) => !open) : undefined} />
      </div>
      <VersionSwitcher item={item} shownId={shown.id} onShow={setShownId} />
      {adjusting ? <AdjustPanel job={job} item={item} source={shown} onClose={() => setAdjusting(false)} /> : null}
    </>
  );
}

/** One result, sized to fit its cell while keeping the image's aspect ratio. */
function StageImage({ item, index, ratio, delivery, onAdjust }: { item: Pick<GenerationItemDto, 'status' | 'error' | 'image'>; index: number; ratio: number; delivery: GenerationJobDto['delivery']; onAdjust?: () => void }) {
  const t = useTranslations('generation.results');
  const ta = useTranslations('generation.adjust');
  const busy = !['succeeded', 'failed', 'cancelled'].includes(item.status);
  const size: CSSProperties = { width: `min(100cqw, calc(100cqh * ${ratio}))`, aspectRatio: String(ratio) };
  return (
    <figure className="flex h-full flex-col items-center justify-center">
      <div style={size} className="group @container relative overflow-hidden rounded-[var(--radius-panel)] bg-surface ring-1 ring-line">
        {item.image ? (
          <img src={item.image.previewUrl} alt={t('imageAlt', { index: index + 1 })} className="size-full object-cover" />
        ) : (
          <div role="status" className="flex size-full flex-col items-center justify-center gap-2 p-4 text-center text-sm text-ink-muted">
            {item.status === 'blocked' ? (
              <Hourglass aria-hidden className="size-6" />
            ) : busy ? (
              <Loader2 aria-hidden className="size-6 animate-spin text-cyc" />
            ) : (
              <AlertCircle aria-hidden className="size-6 text-danger" />
            )}
            <span className={cn(item.status === 'failed' && 'text-danger')}>
              {delivery === 'batch' && item.status === 'provider_pending' ? t('status.batchPending') : t(`status.${item.status}`)}
            </span>
            {delivery === 'batch' && item.status === 'provider_pending' ? <span className="max-w-60 text-xs leading-snug">{t('batchPendingHint')}</span> : null}
            {item.error ? <span className="max-w-60 text-xs leading-snug">{item.error.message}</span> : null}
          </div>
        )}
        {item.image ? (
          <figcaption className="absolute inset-x-2 bottom-2 flex justify-end gap-1.5 opacity-100 transition-opacity lg:opacity-0 lg:group-focus-within:opacity-100 lg:group-hover:opacity-100">
            {onAdjust ? (
              <button
                type="button"
                onClick={onAdjust}
                aria-label={ta('button')}
                title={ta('button')}
                className="mr-auto flex h-9 min-w-9 items-center justify-center gap-1.5 rounded-full bg-surface/95 px-2.5 text-sm font-semibold text-ink shadow ring-1 ring-line hover:bg-surface"
              >
                <Wand2 aria-hidden className="size-4" />
                {/* The label only when the image is wide enough for it next to the other actions. */}
                <span aria-hidden className="hidden @min-[15rem]:inline">
                  {ta('button')}
                </span>
              </button>
            ) : null}
            <StageAction href={item.image.url} label={t('open')} external>
              <Maximize2 aria-hidden className="size-4" />
            </StageAction>
            <StageAction href={`/media/${item.image.assetId}/edit`} label={t('editText')}>
              <PenLine aria-hidden className="size-4" />
            </StageAction>
            <StageAction href={item.image.url} label={t('download')} download>
              <Download aria-hidden className="size-4" />
            </StageAction>
          </figcaption>
        ) : null}
      </div>
    </figure>
  );
}

function StageAction({ href, label, external, download, children }: { href: string; label: string; external?: boolean; download?: boolean; children: React.ReactNode }) {
  const className = 'grid size-9 place-items-center rounded-full bg-surface/95 text-ink shadow ring-1 ring-line hover:bg-surface';
  if (external || download) {
    return (
      <a href={href} target={external ? '_blank' : undefined} rel="noreferrer" download={download || undefined} aria-label={label} title={label} className={className}>
        {children}
      </a>
    );
  }
  return (
    <Link href={href} aria-label={label} title={label} className={className}>
      {children}
    </Link>
  );
}
