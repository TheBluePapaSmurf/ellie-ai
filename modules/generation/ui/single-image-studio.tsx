'use client';

import { useQuery } from '@tanstack/react-query';
import { ChevronDown } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { CREDITS_API, CREDITS_QUERY_KEY, type CreditBalanceDto } from '@ellie/mod-credits/contracts';
import type { AiModelDto } from '@ellie/mod-models/contracts';
import type { SceneCategory } from '@ellie/mod-prompt-library/contracts';
import type { TemplateDto } from '@ellie/mod-templates/contracts';
import { ApiError, Button, FormError, TextField, apiFetch, cn } from '@ellie/ui';
import { MAX_SINGLE_COUNT, type CreateGenerationInput } from '../contracts';
import { GenerationResults } from './generation-results';
import { useCreateGeneration, useModels, usePromptLibrary, useTemplates } from './use-generation';

type TextMode = CreateGenerationInput['text']['mode'];

export interface SingleImageStudioProps {
  /** The product picker is owned by the products module; the page composes it in. */
  renderProductPicker: (value: string | null, onChange: (productId: string) => void) => ReactNode;
}

export function SingleImageStudio({ renderProductPicker }: SingleImageStudioProps) {
  const t = useTranslations('generation.studio');
  const models = useModels();
  const templates = useTemplates();
  const credits = useQuery({ queryKey: CREDITS_QUERY_KEY, queryFn: () => apiFetch<CreditBalanceDto>(CREDITS_API) });
  const create = useCreateGeneration();

  const [productId, setProductId] = useState<string | null>(null);
  const [templateId, setTemplateId] = useState('product-only');
  const [modelKey, setModelKey] = useState<string | null>(null);
  const [quality, setQuality] = useState('standard');
  const [aspectRatio, setAspectRatio] = useState('9:16');
  const [count, setCount] = useState(1);
  const [textMode, setTextMode] = useState<TextMode>('none');
  const [text, setText] = useState({ headline: '', price: '', cta: '' });
  const [overrides, setOverrides] = useState<Partial<Record<SceneCategory, string>>>({});
  const [jobId, setJobId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const model = models.data?.find((m) => m.key === modelKey) ?? models.data?.[0];
  const template = templates.data?.find((tpl) => tpl.id === templateId);
  useEffect(() => {
    if (model && !model.qualityOptions.some((q) => q.key === quality)) setQuality(model.qualityOptions[0]!.key);
    if (model && !model.aspectRatios.includes(aspectRatio as never)) setAspectRatio(model.aspectRatios[0]!);
  }, [model, quality, aspectRatio]);
  useEffect(() => setOverrides({}), [templateId]);

  const costPerImage = model?.qualityOptions.find((q) => q.key === quality)?.creditCost ?? 0;
  const totalCost = costPerImage * count;
  const available = credits.data?.available ?? 0;

  async function generate() {
    setError(null);
    if (!productId) return setError(t('chooseProduct'));
    if (!model) return;
    if (totalCost > available) return setError(t('notEnoughCredits'));
    const content = Object.fromEntries(Object.entries(text).filter(([, v]) => v.trim() !== ''));
    try {
      const job = await create.mutateAsync({
        templateId,
        productId,
        modelKey: model.key,
        quality,
        aspectRatio,
        count,
        text: { mode: textMode, ...(textMode === 'none' ? {} : { content }) },
        overrides,
      });
      setJobId(job.id);
    } catch (e) {
      setError(e instanceof ApiError && e.code === 'PAYMENT_REQUIRED' ? t('notEnoughCredits') : e instanceof Error ? e.message : String(e));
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

        <Section title={t('sections.template')}>
          <div role="radiogroup" className="grid grid-cols-2 gap-3">
            {templates.data?.map((tpl) => (
              <ChoiceCard key={tpl.id} selected={tpl.id === templateId} onSelect={() => setTemplateId(tpl.id)} title={tpl.name} body={tpl.description} />
            ))}
          </div>
        </Section>

        <Section title={t('sections.model')}>
          <div className="flex flex-col gap-4">
            <Select label={t('model')} value={model?.key ?? ''} onChange={setModelKey}>
              {models.data?.map((m) => (
                <option key={m.key} value={m.key}>
                  {m.displayName} — {t('costPerImage', { count: m.qualityOptions[0]!.creditCost })}
                </option>
              ))}
            </Select>
            {model ? <FormatChoices model={model} aspectRatio={aspectRatio} setAspectRatio={setAspectRatio} quality={quality} setQuality={setQuality} /> : null}
          </div>
        </Section>

        <Section title={t('sections.text')}>
          <div role="radiogroup" className="grid grid-cols-3 gap-2">
            {(['none', 'in-model', 'overlay'] as const).map((mode) => (
              <ChoiceCard key={mode} compact selected={textMode === mode} onSelect={() => setTextMode(mode)} title={t(`text.${mode}.label`)} body={t(`text.${mode}.hint`)} />
            ))}
          </div>
          {textMode !== 'none' ? (
            <div className="mt-4 grid gap-3 sm:grid-cols-3">
              {(['headline', 'price', 'cta'] as const).map((field) => (
                <TextField
                  key={field}
                  label={t(`text.${field}`)}
                  placeholder={t(`text.${field}Placeholder`)}
                  maxLength={field === 'headline' ? 40 : field === 'price' ? 12 : 24}
                  value={text[field]}
                  onChange={(e) => setText((prev) => ({ ...prev, [field]: e.target.value }))}
                />
              ))}
            </div>
          ) : null}
        </Section>

        {template ? <SceneOptions template={template} overrides={overrides} setOverrides={setOverrides} /> : null}

        <Section title={t('sections.count')}>
          <div className="flex gap-2">
            {Array.from({ length: MAX_SINGLE_COUNT }, (_, i) => i + 1).map((n) => (
              <Chip key={n} selected={count === n} onClick={() => setCount(n)}>
                {n}
              </Chip>
            ))}
          </div>
        </Section>

        <div className="sticky bottom-4 z-10 flex flex-col gap-3 rounded-[var(--radius-panel)] bg-surface p-4 shadow-[0_16px_40px_-20px_rgba(27,29,42,0.35)] ring-1 ring-line">
          <FormError message={error} />
          <div className="flex items-center justify-between gap-4">
            <p className="text-sm text-ink-muted tabular-nums">{t('summary', { cost: totalCost, available })}</p>
            <Button size="lg" onClick={() => void generate()} disabled={create.isPending || !model}>
              {create.isPending ? t('generating') : t('generate', { count })}
            </Button>
          </div>
        </div>
      </div>

      <GenerationResults jobId={jobId} />
    </div>
  );
}

function SceneOptions({
  template,
  overrides,
  setOverrides,
}: {
  template: TemplateDto;
  overrides: Partial<Record<SceneCategory, string>>;
  setOverrides: (next: Partial<Record<SceneCategory, string>>) => void;
}) {
  const t = useTranslations('generation.studio.scene');
  const library = usePromptLibrary();
  const [open, setOpen] = useState(Object.keys(overrides).length > 0);
  const labelOf = useMemo(() => {
    const map = new Map<string, string>();
    for (const [category, presets] of Object.entries(library.data ?? {})) for (const p of presets) map.set(`${category}/${p.key}`, p.label);
    return map;
  }, [library.data]);

  return (
    <section className="flex flex-col gap-3">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex items-center justify-between text-left">
        <span className="font-display text-lg font-semibold">{t('toggle')}</span>
        <ChevronDown aria-hidden className={cn('size-5 text-ink-muted transition-transform', open && 'rotate-180')} />
      </button>
      {open ? (
        <div className="flex flex-col gap-4">
          <p className="text-sm text-ink-muted">{t('intro')}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {template.overridable.map((category) => {
              const fallback = template.defaults[category];
              return (
                <Select
                  key={category}
                  label={t(`categories.${category}`)}
                  value={overrides[category] ?? ''}
                  onChange={(value) => {
                    const next = { ...overrides };
                    if (value) next[category] = value;
                    else delete next[category];
                    setOverrides(next);
                  }}
                >
                  <option value="">{t('templateDefault', { label: fallback ? labelOf.get(`${category}/${fallback}`) ?? fallback : '—' })}</option>
                  {library.data?.[category].map((preset) => (
                    <option key={preset.key} value={preset.key}>
                      {preset.label}
                    </option>
                  ))}
                </Select>
              );
            })}
          </div>
        </div>
      ) : null}
    </section>
  );
}

function FormatChoices(props: {
  model: AiModelDto;
  aspectRatio: string;
  setAspectRatio: (v: string) => void;
  quality: string;
  setQuality: (v: string) => void;
}) {
  const t = useTranslations('generation.studio');
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-medium">{t('aspectRatio')}</span>
        <div className="flex flex-wrap gap-2">
          {props.model.aspectRatios.map((ratio) => (
            <Chip key={ratio} selected={ratio === props.aspectRatio} onClick={() => props.setAspectRatio(ratio)}>
              {ratio}
            </Chip>
          ))}
        </div>
      </div>
      {props.model.qualityOptions.length > 1 ? (
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">{t('quality')}</span>
          <div className="flex flex-wrap gap-2">
            {props.model.qualityOptions.map((q) => (
              <Chip key={q.key} selected={q.key === props.quality} onClick={() => props.setQuality(q.key)}>
                {q.label} · {t('costPerImage', { count: q.creditCost })}
              </Chip>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="font-display text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function ChoiceCard(props: { selected: boolean; onSelect: () => void; title: string; body: string; compact?: boolean }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={props.selected}
      onClick={props.onSelect}
      className={cn(
        'flex flex-col gap-1 rounded-[var(--radius-control)] text-left ring-1 transition-colors',
        props.compact ? 'p-3' : 'p-4',
        props.selected ? 'bg-cyc-soft ring-2 ring-cyc' : 'bg-surface ring-line hover:ring-ink-muted/50',
      )}
    >
      <span className="text-sm font-semibold">{props.title}</span>
      <span className="text-xs leading-snug text-ink-muted">{props.body}</span>
    </button>
  );
}

function Chip(props: { selected: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={props.selected}
      onClick={props.onClick}
      className={cn(
        'h-9 min-w-11 rounded-full px-3.5 text-sm font-medium tabular-nums ring-1 transition-colors',
        props.selected ? 'bg-ink text-white ring-ink' : 'bg-surface text-ink ring-line hover:ring-ink-muted/50',
      )}
    >
      {props.children}
    </button>
  );
}

function Select(props: { label: string; value: string; onChange: (v: string) => void; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-sm font-medium">{props.label}</span>
      <select
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
        className="h-11 rounded-[var(--radius-control)] bg-surface px-3 text-[0.9375rem] ring-1 ring-line ring-inset focus:ring-2 focus:ring-cyc focus:outline-none"
      >
        {props.children}
      </select>
    </label>
  );
}
