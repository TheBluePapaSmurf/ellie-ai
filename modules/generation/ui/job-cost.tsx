'use client';

import { useFormatter, useTranslations } from 'next-intl';
import type { GenerationJobDto } from '../contracts';

const FINISHED: ReadonlySet<GenerationJobDto['status']> = new Set(['completed', 'partially_failed', 'failed', 'cancelled']);

/** What a finished job really cost (credits, or euros billed on a custom plan); nothing while it runs. */
export function JobCost({ job, className }: { job: GenerationJobDto; className?: string }) {
  const t = useTranslations('generation.cost');
  const format = useFormatter();
  if (!FINISHED.has(job.status)) return null;
  const text =
    job.spent.eur !== null
      ? t('spentEur', { eur: format.number(job.spent.eur, { style: 'currency', currency: 'EUR', maximumFractionDigits: job.spent.eur < 1 ? 3 : 2 }) })
      : t('spent', { credits: job.spent.credits });
  return <p className={className ?? 'text-right text-xs text-ink-muted tabular-nums'}>{text}</p>;
}
