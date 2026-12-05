'use client';

import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { MAX_BULK_PER_PRODUCT, MAX_BULK_TOTAL } from '../contracts';
import { BulkProgress } from './bulk-progress';
import { PromptBar } from './prompt-bar';
import {
  PanelField,
  StudioSettingsFields,
  type RenderAvatarPicker,
  useAvailableCredits,
  useGenerationSettings,
  useSubmitErrorMessage,
} from './settings-form';
import { useOfferProblem, type PriceContext } from './offer-fields';
import { StudioWorkspace } from './studio-workspace';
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

/** Bulk generation: the same settings and prompt for several products, up to 200 images in one batch. */
export function BulkStudio({ renderProductPicker, renderAvatarPicker }: BulkStudioProps) {
  const t = useTranslations('generation.bulk');
  const ts = useTranslations('generation.studio');
  const settings = useGenerationSettings({ batch: true });
  const available = useAvailableCredits();
  const toMessage = useSubmitErrorMessage();
  const create = useCreateBulkGeneration();
  const [lines, setLines] = useState<ProductLine[]>([]);
  const [jobId, setJobId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const total = lines.reduce((sum, line) => sum + line.count, 0);
  const cost = settings.costPerImage * total;
  const price: PriceContext = { mode: 'bulk' };
  const offerProblem = useOfferProblem(settings.offer, price);

  const validate = () => {
    if (lines.length === 0) return t('chooseProducts');
    if (total > MAX_BULK_TOTAL) return t('tooMany', { max: MAX_BULK_TOTAL });
    if (settings.textMode !== 'none' && offerProblem) return offerProblem;
    if (cost > available) return ts('notEnoughCredits');
    return null;
  };

  async function generate() {
    setError(null);
    const base = settings.toSettings();
    if (!base) return;
    try {
      setJobId((await create.mutateAsync({ ...base, products: lines, delivery: settings.delivery })).id);
    } catch (e) {
      setError(toMessage(e));
    }
  }

  return (
    <StudioWorkspace
      title={t('title')}
      panel={
        <>
          <PanelField label={t('products')}>
            <p className="text-xs text-ink-muted">{t('productsHint', { max: MAX_BULK_PER_PRODUCT })}</p>
            {renderProductPicker(lines, setLines, MAX_BULK_PER_PRODUCT)}
          </PanelField>
          <StudioSettingsFields settings={settings} price={price} renderAvatarPicker={renderAvatarPicker} />
        </>
      }
      stage={<BulkProgress jobId={jobId} />}
      promptBar={
        <PromptBar
          settings={settings}
          imageCount={total}
          cost={cost}
          available={available}
          pending={create.isPending}
          error={error}
          validate={validate}
          onConfirm={() => void generate()}
          confirmSelf={settings.usesSelfAvatar}
        />
      }
    />
  );
}
