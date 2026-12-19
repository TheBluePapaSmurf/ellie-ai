'use client';

import { FlaskConical, Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { roundCredits } from '@ellie/mod-credits/contracts';
import { Button, FormError, SegmentedControl, cn } from '@ellie/ui';
import { MAX_SINGLE_COUNT } from '../contracts';
import { StageItem } from './generation-results';
import { JobCost } from './job-cost';
import { useAvailableCredits, useSpending, useSubmitErrorMessage } from './settings-form';
import { useCreateTemplateTest, useLiveGeneration, useModels } from './use-generation';

const RATIO: Record<string, number> = { '9:16': 9 / 16, '3:4': 3 / 4, '4:5': 4 / 5, '1:1': 1, '16:9': 16 / 9 };

export interface TemplateTestPanelProps {
  /** `custom-<uuid>` of a saved template. */
  templateId: string;
  format: 'image' | 'carousel';
  /** Carousel: images one run makes. */
  slides: number;
  aspectRatio: string;
  /** Product field from the products module (composed in by the page). */
  renderProductPicker: (value: string | null, onChange: (productId: string | null) => void) => ReactNode;
  /** Runs before the test starts (e.g. saves unsaved changes); false = don't start. */
  prepare?: () => Promise<boolean>;
  /** Shown above the button, e.g. "Your changes are saved first". */
  note?: string;
}

/**
 * "Test this template": pick a product, see the result right here. Two steps, like the Studio:
 * the first click shows what it costs, the second starts it.
 */
export function TemplateTestPanel({ templateId, format, slides, aspectRatio, renderProductPicker, prepare, note }: TemplateTestPanelProps) {
  const t = useTranslations('generation.templateTest');
  const models = useModels();
  const spending = useSpending();
  const available = useAvailableCredits();
  const create = useCreateTemplateTest();
  const errorMessage = useSubmitErrorMessage();
  const [productId, setProductId] = useState<string | null>(null);
  const [modelKey, setModelKey] = useState('');
  const [count, setCount] = useState(1);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const { job } = useLiveGeneration(jobId);

  const usable = useMemo(() => (models.data ?? []).filter((m) => (m.aspectRatios as readonly string[]).length > 0), [models.data]);
  useEffect(() => {
    if (!modelKey && usable[0]) setModelKey(usable[0].key);
  }, [usable, modelKey]);
  const model = usable.find((m) => m.key === modelKey);
  const images = format === 'carousel' ? slides : count;
  const shape = model && (model.aspectRatios as readonly string[]).includes(aspectRatio) ? aspectRatio : (model?.aspectRatios[0] ?? aspectRatio);
  const price = model ? spending.creditPrices.get(model.key) : undefined;
  const perImage = price ? (price.byAspectRatio[shape]?.direct ?? price.direct) : null;
  const credits = perImage === null || perImage === undefined ? null : roundCredits(perImage * images);
  const eur = model ? spending.prices.get(model.key)?.directEur : undefined;
  const costText = spending.custom
    ? eur !== undefined
      ? t('costEur', { amount: (eur * images).toFixed(2) })
      : t('noPrice')
    : credits !== null
      ? t('costCredits', { count: credits })
      : t('noPrice');
  const tooExpensive = !spending.custom && credits !== null && credits > available;

  useEffect(() => setConfirming(false), [productId, modelKey, count, templateId]);

  async function start() {
    if (!productId || !model) return;
    setError(null);
    if (prepare && !(await prepare())) {
      setConfirming(false);
      return;
    }
    try {
      const run = await create.mutateAsync({ templateId, productId, modelKey: model.key, count: format === 'carousel' ? 1 : count });
      setJobId(run.id);
      setConfirming(false);
    } catch (e) {
      setError(errorMessage(e));
      setConfirming(false);
    }
  }

  const ratio = RATIO[job?.aspectRatio ?? shape] ?? 3 / 4;
  return (
    <section aria-labelledby="template-test-title" className="flex flex-col gap-5 rounded-[var(--radius-panel)] bg-surface p-5 ring-1 ring-line sm:p-6">
      <div className="flex items-center gap-2.5">
        <FlaskConical aria-hidden className="size-5 text-cyc" />
        <h2 id="template-test-title" className="font-display text-lg font-semibold">
          {t('title')}
        </h2>
      </div>

      {/* The picker brings its own "Product" label. */}
      {renderProductPicker(productId, setProductId)}

      <label className="flex flex-col gap-1.5 text-sm font-medium">
        {t('model')}
        <select
          value={modelKey}
          onChange={(e) => setModelKey(e.target.value)}
          className="h-11 rounded-[var(--radius-control)] bg-surface px-3 text-[0.9375rem] font-normal ring-1 ring-line ring-inset focus:ring-2 focus:ring-cyc focus:outline-none"
        >
          {usable.map((m) => (
            <option key={m.key} value={m.key}>
              {m.displayName}
            </option>
          ))}
        </select>
      </label>

      {format === 'image' ? (
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">{t('count')}</span>
          <SegmentedControl
            label={t('count')}
            value={String(count)}
            onChange={(v) => setCount(Number(v))}
            options={Array.from({ length: MAX_SINGLE_COUNT }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))}
          />
        </div>
      ) : (
        <p className="text-sm text-ink-muted">{t('slides', { count: slides })}</p>
      )}

      {note ? <p className="text-sm text-ink-muted">{note}</p> : null}
      <FormError message={error ?? (tooExpensive ? t('notEnough') : null)} />

      {confirming ? (
        <div className="flex flex-col gap-3 rounded-[var(--radius-control)] bg-cyc-soft p-4 ring-1 ring-cyc/30">
          <p className="text-sm">
            <span className="font-semibold">{t('confirm', { count: images })}</span> · {costText}
          </p>
          <div className="flex gap-2">
            <Button type="button" onClick={() => void start()} disabled={create.isPending}>
              {create.isPending ? <Loader2 aria-hidden className="size-4 animate-spin" /> : null}
              {t('confirmYes')}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setConfirming(false)}>
              {t('confirmNo')}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-sm text-ink-muted">{costText}</span>
          <Button type="button" disabled={!productId || !model || tooExpensive || (!spending.custom && credits === null)} onClick={() => setConfirming(true)}>
            {t('run')}
          </Button>
        </div>
      )}

      {job ? (
        <div className="flex flex-col gap-3 border-t border-line pt-5">
          <ul className={cn('grid gap-3', job.items.length > 1 ? 'grid-cols-2' : 'grid-cols-1')}>
            {job.items.map((item) => (
              <li key={item.id} className="flex flex-col gap-1.5">
                {job.type === 'carousel' ? <span className="text-xs font-semibold tracking-wide text-ink-muted uppercase">{t('slide', { number: item.index + 1 })}</span> : null}
                <StageItem job={job} item={item} ratio={ratio} />
              </li>
            ))}
          </ul>
          <JobCost job={job} />
        </div>
      ) : null}
    </section>
  );
}
