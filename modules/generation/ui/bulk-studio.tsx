'use client';

import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { MAX_BULK_PER_PRODUCT, MAX_BULK_TOTAL } from '../contracts';
import { BulkProgress } from './bulk-progress';
import {
  GenerationSettingsFields,
  type RenderAvatarPicker,
  Section,
  SubmitBar,
  useAvailableCredits,
  useGenerationSettings,
  useSubmitErrorMessage,
} from './settings-form';
import { useCreateBulkGeneration } from './use-generation';

export interface ProductLine {
  productId: string;
  count: number;
}

export interface BulkStudioProps {
  /** Multi-product picker from the products module, composed in by the page. */
  renderProductPicker: (value: ProductLine[], onChange: (next: ProductLine[]) => void, maxPerProduct: number) => ReactNode;
  /** Avatar picker from the avatars module (shown for person templates). */
  renderAvatarPicker?: RenderAvatarPicker;
}

/** Bulk generation: the same settings for several products, up to 200 images in one batch. */
export function BulkStudio({ renderProductPicker, renderAvatarPicker }: BulkStudioProps) {
  const t = useTranslations('generation.bulk');
  const ts = useTranslations('generation.studio');
  const settings = useGenerationSettings();
  const available = useAvailableCredits();
  const toMessage = useSubmitErrorMessage();
  const create = useCreateBulkGeneration();
  const [lines, setLines] = useState<ProductLine[]>([]);
  const [jobId, setJobId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const total = lines.reduce((sum, line) => sum + line.count, 0);
  const cost = settings.costPerImage * total;

  async function generate() {
    setError(null);
    const base = settings.toSettings();
    if (lines.length === 0) return setError(t('chooseProducts'));
    if (total > MAX_BULK_TOTAL) return setError(t('tooMany', { max: MAX_BULK_TOTAL }));
    if (!base) return;
    if (cost > available) return setError(ts('notEnoughCredits'));
    try {
      setJobId((await create.mutateAsync({ ...base, products: lines })).id);
    } catch (e) {
      setError(toMessage(e));
    }
  }

  return (
    <div className="grid gap-10 lg:grid-cols-[minmax(0,480px)_minmax(0,1fr)] lg:gap-14">
      <div className="flex flex-col gap-8">
        <header className="flex flex-col gap-2">
          <h1 className="font-display text-[clamp(2rem,4vw,2.75rem)] leading-[1.05] font-semibold tracking-[-0.025em]">{t('title')}</h1>
          <p className="text-ink-muted">{t('intro', { max: MAX_BULK_TOTAL })}</p>
        </header>

        <Section title={t('products')}>
          <p className="-mt-1 text-sm text-ink-muted">{t('productsHint', { max: MAX_BULK_PER_PRODUCT })}</p>
          {renderProductPicker(lines, setLines, MAX_BULK_PER_PRODUCT)}
        </Section>
        <GenerationSettingsFields settings={settings} renderAvatarPicker={renderAvatarPicker} />

        <SubmitBar
          cost={cost}
          available={available}
          label={t('generate', { count: total })}
          pending={create.isPending}
          disabled={!settings.model || total === 0}
          error={error}
          onSubmit={() => void generate()}
        />
      </div>

      <BulkProgress jobId={jobId} />
    </div>
  );
}
