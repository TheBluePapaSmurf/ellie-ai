'use client';

import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { MAX_SINGLE_COUNT } from '../contracts';
import { GenerationResults } from './generation-results';
import {
  Chip,
  GenerationSettingsFields,
  type RenderAvatarPicker,
  Section,
  SubmitBar,
  useAvailableCredits,
  useGenerationSettings,
  useSubmitErrorMessage,
} from './settings-form';
import { useCreateGeneration } from './use-generation';

export interface SingleImageStudioProps {
  /** The product picker is owned by the products module; the page composes it in. */
  renderProductPicker: (value: string | null, onChange: (productId: string) => void) => ReactNode;
  /** Avatar picker from the avatars module (shown for person templates). */
  renderAvatarPicker?: RenderAvatarPicker;
}

export function SingleImageStudio({ renderProductPicker, renderAvatarPicker }: SingleImageStudioProps) {
  const t = useTranslations('generation.studio');
  const settings = useGenerationSettings();
  const available = useAvailableCredits();
  const toMessage = useSubmitErrorMessage();
  const create = useCreateGeneration();
  const [productId, setProductId] = useState<string | null>(null);
  const [count, setCount] = useState(1);
  const [jobId, setJobId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const totalCost = settings.costPerImage * count;

  async function generate() {
    setError(null);
    const base = settings.toSettings();
    if (!productId) return setError(t('chooseProduct'));
    if (!base) return;
    if (totalCost > available) return setError(t('notEnoughCredits'));
    try {
      setJobId((await create.mutateAsync({ ...base, productId, count })).id);
    } catch (e) {
      setError(toMessage(e));
    }
  }

  return (
    <div className="grid gap-10 lg:grid-cols-[minmax(0,440px)_minmax(0,1fr)] lg:gap-14">
      <div className="flex flex-col gap-8">
        <header className="flex flex-col gap-2">
          <h1 className="font-display text-[clamp(2rem,4vw,2.75rem)] leading-[1.05] font-semibold tracking-[-0.025em]">{t('title')}</h1>
          <p className="text-ink-muted">{t('intro')}</p>
        </header>

        <Section title={t('sections.product')}>{renderProductPicker(productId, setProductId)}</Section>
        <GenerationSettingsFields settings={settings} renderAvatarPicker={renderAvatarPicker} />
        <Section title={t('sections.count')}>
          <div className="flex gap-2">
            {Array.from({ length: MAX_SINGLE_COUNT }, (_, i) => i + 1).map((n) => (
              <Chip key={n} selected={count === n} onClick={() => setCount(n)}>
                {n}
              </Chip>
            ))}
          </div>
        </Section>

        <SubmitBar
          cost={totalCost}
          available={available}
          label={t('generate', { count })}
          pending={create.isPending}
          disabled={!settings.model}
          error={error}
          onSubmit={() => void generate()}
        />
      </div>

      <GenerationResults jobId={jobId} />
    </div>
  );
}
