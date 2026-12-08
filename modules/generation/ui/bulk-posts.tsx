'use client';

import { AlertCircle, Layers, Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useState, type ReactNode } from 'react';
import { CarouselLanguage, MAX_PAID_POST_SLIDES, type PostTemplateId } from '@ellie/mod-prompt-engine/contracts';
import { MultiPickerField, PickerField, cn } from '@ellie/ui';
import { MAX_POST_BATCH_PER_PRODUCT, MAX_POST_BATCH_TOTAL } from '../contracts';
import { PromptBar } from './prompt-bar';
import { PanelField, type RenderAvatarPicker, useAvailableCredits, useGenerationSettings, useSubmitErrorMessage } from './settings-form';
import { StudioWorkspace } from './studio-workspace';
import { useCreatePostBatch, usePolledJob, usePostBatch, usePostTemplates } from './use-generation';

/** A product and how many posts it gets (same shape as the bulk image lines). */
interface ProductLine {
  productId: string;
  count: number;
}

/**
 * Bulk posts: several posts per product from the post templates. The worker writes them one after
 * another (each knows the hooks before it) and starts each post's slides; a post that can't be
 * written is reported and the rest goes on. The credit check counts every post at 3 paid slides.
 */
export function BulkPostsStudio({
  renderProductPicker,
  renderAvatarPicker,
  modeSwitch,
}: {
  renderProductPicker: (value: ProductLine[], onChange: (next: ProductLine[]) => void, maxPerProduct: number) => ReactNode;
  renderAvatarPicker?: RenderAvatarPicker;
  modeSwitch: ReactNode;
}) {
  const t = useTranslations('generation.bulk.posts');
  const tp = useTranslations('generation.post');
  const ts = useTranslations('generation.studio');
  const settings = useGenerationSettings({ avatarWithoutTemplate: true, batch: true });
  const available = useAvailableCredits();
  const toMessage = useSubmitErrorMessage();
  const templates = usePostTemplates();
  const create = useCreatePostBatch();
  const [lines, setLines] = useState<ProductLine[]>([]);
  const [language, setLanguage] = useState<CarouselLanguage>('nl');
  const [templateIds, setTemplateIds] = useState<string[]>([]);
  const [batchId, setBatchId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { setAspectRatio, avatarId, setAvatarId, usesSelfAvatar } = settings;
  useEffect(() => setAspectRatio('9:16'), [setAspectRatio]);

  const posts = lines.reduce((sum, line) => sum + line.count, 0);
  const images = posts * MAX_PAID_POST_SLIDES;
  const cost = settings.costPerImage * images;

  const validate = () => {
    if (lines.length === 0) return t('chooseProducts');
    if (posts > MAX_POST_BATCH_TOTAL) return t('tooMany', { max: MAX_POST_BATCH_TOTAL });
    if (cost > available) return ts('notEnoughCredits');
    return null;
  };

  async function generate() {
    if (!settings.model) return;
    setError(null);
    try {
      const batch = await create.mutateAsync({
        products: lines.map((l) => ({ productId: l.productId, posts: l.count })),
        language,
        ...(templateIds.length ? { templateIds: templateIds as PostTemplateId[] } : {}),
        modelKey: settings.model.key,
        delivery: settings.delivery,
        ...(avatarId ? { avatarId } : {}),
        ...(usesSelfAvatar ? { selfConsent: true as const } : {}),
        ...(settings.prompt.trim() ? { direction: settings.prompt.trim() } : {}),
      });
      setBatchId(batch.id);
    } catch (e) {
      setError(toMessage(e));
    }
  }

  return (
    <StudioWorkspace
      title={ts('title')}
      panel={
        <>
          {modeSwitch}
          <PanelField label={t('products')}>
            <p className="text-xs text-ink-muted">{t('productsHint', { max: MAX_POST_BATCH_PER_PRODUCT })}</p>
            {renderProductPicker(lines, setLines, MAX_POST_BATCH_PER_PRODUCT)}
          </PanelField>
          <MultiPickerField
            label={t('templates')}
            closeLabel={ts('close')}
            values={templateIds}
            onChange={setTemplateIds}
            placeholder={t('allTemplates')}
            hint={t('templatesHint')}
            options={(templates.data ?? []).map((tpl) => ({ value: tpl.id, title: tpl.name, description: tp(`templateHints.${tpl.id}`) }))}
          />
          {renderAvatarPicker ? <PanelField label={ts('fields.avatar')}>{renderAvatarPicker(avatarId, setAvatarId)}</PanelField> : null}
          <PickerField
            label={tp('language')}
            closeLabel={ts('close')}
            value={language}
            onChange={(v) => setLanguage(v as CarouselLanguage)}
            hint={tp('languageHint')}
            options={CarouselLanguage.options.map((lang) => ({ value: lang, title: tp(`languages.${lang}`) }))}
          />
          <p className="text-xs text-ink-muted">{t('offerNote')}</p>
        </>
      }
      stage={<PostBatchProgress batchId={batchId} />}
      promptBar={
        <PromptBar
          settings={settings}
          imageCount={images}
          cost={cost}
          available={available}
          pending={create.isPending}
          error={error}
          validate={validate}
          onConfirm={() => void generate()}
          confirmSelf={usesSelfAvatar}
          fixedFormat
          generateLabel={t('generate', { count: posts })}
          placeholder={tp('placeholder')}
        />
      }
    />
  );
}

/** The batch while the worker writes its posts, then every post's slides as they arrive. */
function PostBatchProgress({ batchId }: { batchId: string | null }) {
  const t = useTranslations('generation.bulk.posts.progress');
  const batch = usePostBatch(batchId);
  if (!batchId || !batch.data) {
    return (
      <section className="flex h-full flex-col items-center justify-center gap-3 text-center">
        {batchId ? <Loader2 aria-hidden className="size-6 animate-spin text-cyc" /> : <Layers aria-hidden className="size-8 text-ink-muted" />}
        <h2 className="font-display text-2xl font-semibold">{t('emptyTitle')}</h2>
        <p className="max-w-sm text-ink-muted">{t('empty')}</p>
      </section>
    );
  }
  const b = batch.data;
  const writing = b.status === 'queued' || b.status === 'running';
  return (
    <section aria-labelledby="post-batch" className="flex h-full min-h-0 flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="post-batch" className="font-display text-xl font-semibold">
          {writing ? t('writing') : t('written')}
        </h2>
        <span role="status" className="text-sm text-ink-muted tabular-nums">
          {t('counts', { created: b.created, total: b.total, failed: b.failed })}
        </span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-backdrop">
        <div className="h-full bg-cyc transition-[width]" style={{ width: `${b.total ? Math.round(((b.created + b.failed) / b.total) * 100) : 0}%` }} />
      </div>
      {b.errors.length ? (
        <ul className="flex flex-col gap-1 rounded-[var(--radius-control)] bg-danger/10 p-3 text-sm text-danger">
          {b.errors.map((e, i) => (
            <li key={i} className="flex items-start gap-2">
              <AlertCircle aria-hidden className="mt-0.5 size-4 shrink-0" />
              {e.message}
            </li>
          ))}
        </ul>
      ) : null}
      <ul className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pr-1">
        {b.jobIds.map((id, i) => (
          <PostRow key={id} jobId={id} number={i + 1} />
        ))}
      </ul>
    </section>
  );
}

function PostRow({ jobId, number }: { jobId: string; number: number }) {
  const t = useTranslations('generation.bulk.posts.progress');
  const { data: job } = usePolledJob(jobId);
  return (
    <li className="flex flex-col gap-2 rounded-[var(--radius-panel)] bg-surface p-3 ring-1 ring-line">
      <div className="flex items-center justify-between gap-2 text-sm">
        <span className="font-medium">{t('post', { n: number })}</span>
        <span className="truncate text-ink-muted">{job?.post?.hook ?? ''}</span>
      </div>
      <div className="flex gap-2">
        {(job?.items ?? []).map((item) => (
          <div key={item.id} className="aspect-[9/16] w-24 overflow-hidden rounded-[calc(var(--radius-panel)-4px)] bg-backdrop">
            {item.image ? (
              <a href={item.image.previewUrl} target="_blank" rel="noreferrer">
                <img src={item.image.thumbUrl} alt={t('slide', { n: item.index + 1 })} className="size-full object-cover" />
              </a>
            ) : (
              <div className={cn('grid size-full place-items-center p-1 text-center text-xs', item.status === 'failed' ? 'text-danger' : 'text-ink-muted')}>
                {item.status === 'failed' ? t('failed') : item.status === 'blocked' ? t('waiting') : <Loader2 aria-label={t('making')} className="size-4 animate-spin" />}
              </div>
            )}
          </div>
        ))}
      </div>
    </li>
  );
}
