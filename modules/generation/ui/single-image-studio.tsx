'use client';

import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { MAX_SINGLE_COUNT } from '../contracts';
import { GenerationResults } from './generation-results';
import { BarSelect, PromptBar } from './prompt-bar';
import {
  StudioSettingsFields,
  type RenderAvatarPicker,
  useAvailableCredits,
  useGenerationSettings,
  useSubmitErrorMessage,
} from './settings-form';
import { useOfferProblem, useStandardPrice, type PriceContext } from './offer-fields';
import { StudioWorkspace } from './studio-workspace';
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
  const cost = settings.costOf(count);
  const price: PriceContext = { mode: 'single', productId, standardPriceCents: useStandardPrice(productId) };
  const offerProblem = useOfferProblem(settings.offer, price);

  const validate = () => {
    if (!productId) return t('chooseProduct');
    if (!settings.fitsProducts([productId])) return t('ownTemplates.notForProduct', { count: 1 });
    if (settings.textMode !== 'none' && settings.textFields.offer && offerProblem) return offerProblem;
    if (cost > available) return t('notEnoughCredits');
    return null;
  };

  async function generate() {
    setError(null);
    const base = settings.toSettings();
    if (!productId || !base) return;
    try {
      setJobId((await create.mutateAsync({ ...base, productId, count })).id);
    } catch (e) {
      setError(toMessage(e));
    }
  }

  return (
    <StudioWorkspace
      title={t('title')}
      panel={
        <>
          {renderProductPicker(productId, setProductId)}
          <StudioSettingsFields settings={settings} price={price} productIds={productId ? [productId] : []} renderAvatarPicker={renderAvatarPicker} />
        </>
      }
      stage={<GenerationResults jobId={jobId} />}
      promptBar={
        <PromptBar
          settings={settings}
          imageCount={count}
          cost={cost}
          available={available}
          pending={create.isPending}
          error={error}
          validate={validate}
          onConfirm={() => void generate()}
          confirmSelf={settings.usesSelfAvatar}
          extraControl={
            <BarSelect label={t('promptBar.count')} value={count} onChange={(v) => setCount(Number(v))}>
              {Array.from({ length: MAX_SINGLE_COUNT }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>
                  {t('promptBar.images', { count: n })}
                </option>
              ))}
            </BarSelect>
          }
        />
      }
    />
  );
}
