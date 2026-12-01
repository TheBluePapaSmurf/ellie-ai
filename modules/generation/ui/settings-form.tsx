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
import type { GenerationSettings } from '../contracts';
import { useModels, usePromptLibrary, useTemplates } from './use-generation';

type TextMode = GenerationSettings['text']['mode'];

/**
 * Settings shared by the single and bulk Studio: template, model, format, quality, text and
 * scene. One hook + one component, so both screens behave identically.
 */
export function useGenerationSettings() {
  const models = useModels();
  const templates = useTemplates();
  const [templateId, setTemplateId] = useState('product-only');
  const [modelKey, setModelKey] = useState<string | null>(null);
  const [quality, setQuality] = useState('standard');
  const [aspectRatio, setAspectRatio] = useState('9:16');
  const [textMode, setTextMode] = useState<TextMode>('none');
  const [text, setText] = useState({ headline: '', price: '', cta: '' });
  const [overrides, setOverrides] = useState<Partial<Record<SceneCategory, string>>>({});
  const [avatarId, setAvatarId] = useState<string | null>(null);

  const model = models.data?.find((m) => m.key === modelKey) ?? models.data?.[0];
  const template = templates.data?.find((tpl) => tpl.id === templateId);
  useEffect(() => {
    if (model && !model.qualityOptions.some((q) => q.key === quality)) setQuality(model.qualityOptions[0]!.key);
    if (model && !model.aspectRatios.includes(aspectRatio as never)) setAspectRatio(model.aspectRatios[0]!);
  }, [model, quality, aspectRatio]);
  useEffect(() => setOverrides({}), [templateId]);

  const costPerImage = model?.qualityOptions.find((q) => q.key === quality)?.creditCost ?? 0;

  /** The request body part shared by both endpoints. */
  const toSettings = (): GenerationSettings | null => {
    if (!model) return null;
    const content = Object.fromEntries(Object.entries(text).filter(([, v]) => v.trim() !== ''));
    return {
      templateId,
      modelKey: model.key,
      quality,
      aspectRatio,
      text: { mode: textMode, ...(textMode === 'none' ? {} : { content }) },
      overrides,
      ...(template?.acceptsAvatar && avatarId ? { avatarId } : {}),
    };
  };

  return {
    models: models.data ?? [],
    templates: templates.data ?? [],
    model,
    template,
    templateId,
    setTemplateId,
    setModelKey,
    quality,
    setQuality,
    aspectRatio,
    setAspectRatio,
    textMode,
    setTextMode,
    text,
    setText,
    overrides,
    setOverrides,
    avatarId,
    setAvatarId,
    costPerImage,
    toSettings,
  };
}

export type GenerationSettingsState = ReturnType<typeof useGenerationSettings>;

/** Avatar picker from the avatars module, composed in by the page. */
export type RenderAvatarPicker = (value: string | null, onChange: (avatarId: string | null) => void) => ReactNode;

export function GenerationSettingsFields({
  settings: s,
  renderAvatarPicker,
}: {
  settings: GenerationSettingsState;
  renderAvatarPicker?: RenderAvatarPicker;
}) {
  const t = useTranslations('generation.studio');
  return (
    <>
      <Section title={t('sections.template')}>
        <div role="radiogroup" className="grid grid-cols-2 gap-3">
          {s.templates.map((tpl) => (
            <ChoiceCard key={tpl.id} selected={tpl.id === s.templateId} onSelect={() => s.setTemplateId(tpl.id)} title={tpl.name} body={tpl.description} />
          ))}
        </div>
      </Section>

      {s.template?.acceptsAvatar && renderAvatarPicker ? (
        <Section title={t('sections.avatar')}>{renderAvatarPicker(s.avatarId, s.setAvatarId)}</Section>
      ) : null}

      <Section title={t('sections.model')}>
        <div className="flex flex-col gap-4">
          <Select label={t('model')} value={s.model?.key ?? ''} onChange={s.setModelKey}>
            {s.models.map((m) => (
              <option key={m.key} value={m.key}>
                {m.displayName} — {t('costPerImage', { count: m.qualityOptions[0]!.creditCost })}
              </option>
            ))}
          </Select>
          {s.model ? (
            <FormatChoices model={s.model} aspectRatio={s.aspectRatio} setAspectRatio={s.setAspectRatio} quality={s.quality} setQuality={s.setQuality} />
          ) : null}
        </div>
      </Section>

      <Section title={t('sections.text')}>
        <div role="radiogroup" className="grid grid-cols-3 gap-2">
          {(['none', 'in-model', 'overlay'] as const).map((mode) => (
            <ChoiceCard key={mode} compact selected={s.textMode === mode} onSelect={() => s.setTextMode(mode)} title={t(`text.${mode}.label`)} body={t(`text.${mode}.hint`)} />
          ))}
        </div>
        {s.textMode !== 'none' ? (
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            {(['headline', 'price', 'cta'] as const).map((field) => (
              <TextField
                key={field}
                label={t(`text.${field}`)}
                placeholder={t(`text.${field}Placeholder`)}
                maxLength={field === 'headline' ? 40 : field === 'price' ? 12 : 24}
                value={s.text[field]}
                onChange={(e) => s.setText((prev) => ({ ...prev, [field]: e.target.value }))}
              />
            ))}
          </div>
        ) : null}
      </Section>

      {s.template ? <SceneOptions template={s.template} overrides={s.overrides} setOverrides={s.setOverrides} /> : null}
    </>
  );
}

/** Shared credits read (same cache entry as the top-bar badge). */
export function useAvailableCredits(): number {
  const credits = useQuery({ queryKey: CREDITS_QUERY_KEY, queryFn: () => apiFetch<CreditBalanceDto>(CREDITS_API) });
  return credits.data?.available ?? 0;
}

/** Sticky footer with cost summary, error and the submit button. */
export function SubmitBar(props: {
  cost: number;
  available: number;
  label: string;
  pending: boolean;
  disabled?: boolean;
  error: string | null;
  onSubmit: () => void;
}) {
  const t = useTranslations('generation.studio');
  return (
    <div className="sticky bottom-4 z-10 flex flex-col gap-3 rounded-[var(--radius-panel)] bg-surface p-4 shadow-[0_16px_40px_-20px_rgba(27,29,42,0.35)] ring-1 ring-line">
      <FormError message={props.error} />
      <div className="flex items-center justify-between gap-4">
        <p className="text-sm text-ink-muted tabular-nums">{t('summary', { cost: props.cost, available: props.available })}</p>
        <Button size="lg" onClick={props.onSubmit} disabled={props.pending || props.disabled}>
          {props.pending ? t('generating') : props.label}
        </Button>
      </div>
    </div>
  );
}

/** Maps API errors to the Studio's own wording. */
export function useSubmitErrorMessage() {
  const t = useTranslations('generation.studio');
  return (error: unknown): string => {
    if (error instanceof ApiError && error.code === 'PAYMENT_REQUIRED') return t('notEnoughCredits');
    if (error instanceof ApiError && error.code === 'RATE_LIMITED') return t('rateLimited');
    return error instanceof Error ? error.message : String(error);
  };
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

export function Section({ title, children }: { title: string; children: ReactNode }) {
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

export function Chip(props: { selected: boolean; onClick: () => void; children: ReactNode }) {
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
