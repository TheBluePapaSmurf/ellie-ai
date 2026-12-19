'use client';

import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react';
import { CREDIT_PRICES_API, CREDIT_PRICES_QUERY_KEY, CREDITS_API, CREDITS_QUERY_KEY, roundCredits, type CreditBalanceDto, type CreditPriceDto } from '@ellie/mod-credits/contracts';
import { CUSTOM_PLAN_API, CUSTOM_PLAN_QUERY_KEY, type CustomPlanUsageDto } from '@ellie/mod-custom-plans/contracts';
import type { AiModelDto, Delivery } from '@ellie/mod-models/contracts';
import { TEXT_LIMITS } from '@ellie/mod-prompt-engine/contracts';
import type { SceneCategory } from '@ellie/mod-prompt-library/contracts';
import { ChevronDown, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { ApiError, PickerField, TextField, apiFetch } from '@ellie/ui';
import type { GenerationSettings } from '../contracts';
import { HeadlineSuggest } from './headline-suggest';
import { OfferFields, useOfferState, type PriceContext } from './offer-fields';
import { useModels, usePromptLibrary, useTemplates } from './use-generation';

type TextMode = GenerationSettings['text']['mode'];

const TEXT_MODES: readonly TextMode[] = ['none', 'in-model', 'overlay'];

/**
 * Settings shared by the single and bulk Studio: template, model, format, text, scene and the
 * prompt. One hook, so both screens behave identically. Quality isn't offered in the Studio:
 * every request uses the model's first (standard) quality.
 * `batch`: bulk and carousels offer Economy (provider batch API, half price, up to 24 h) — the default there.
 */
export function useGenerationSettings(options: { avatarWithoutTemplate?: boolean; batch?: boolean } = {}) {
  const models = useModels();
  const templates = useTemplates();
  const [templateId, setTemplateId] = useState('product-only');
  const [modelKey, setModelKey] = useState<string | null>(null);
  const [aspectRatio, setAspectRatio] = useState('9:16');
  const [chosenTextMode, setTextMode] = useState<TextMode>('none');
  const [text, setText] = useState({ headline: '', cta: '' });
  const offer = useOfferState();
  const [overrides, setOverrides] = useState<Partial<Record<SceneCategory, string>>>({});
  const [avatar, setAvatar] = useState<{ id: string; isSelf: boolean } | null>(null);
  const [prompt, setPrompt] = useState('');
  const [delivery, setDelivery] = useState<Delivery>(options.batch ? 'batch' : 'direct');

  // "Use in Studio" on a template opens the Studio with it chosen (?template=<id>).
  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get('template');
    if (wanted && templates.data?.some((tpl) => tpl.id === wanted)) setTemplateId(wanted);
    // Once, when the templates have loaded.
  }, [templates.isSuccess]);
  const template = templates.data?.find((tpl) => tpl.id === templateId);
  /** The user's own template says which scene options and products it goes with; its prompt carries its own text. */
  const rules = template?.custom ?? null;
  const textModes = rules ? TEXT_MODES.filter((mode) => mode === 'none') : TEXT_MODES;
  // A text option the template doesn't allow falls back to its first one.
  const textMode = textModes.includes(chosenTextMode) ? chosenTextMode : (textModes[0] ?? 'none');
  const textFields = { headline: !rules, cta: !rules, offer: !rules };
  // Carousels have no template: the avatar always applies there.
  const avatarId = options.avatarWithoutTemplate || template?.acceptsAvatar ? (avatar?.id ?? null) : null;
  /** The user's own avatar is chosen: needs "this is me" at Generate and a model that keeps faces. */
  const usesSelfAvatar = Boolean(avatarId && avatar?.isSelf);
  const usableModels = useMemo(
    () => (usesSelfAvatar ? (models.data ?? []).filter(keepsIdentity) : (models.data ?? [])),
    [models.data, usesSelfAvatar],
  );
  const model = usableModels.find((m) => m.key === modelKey) ?? usableModels[0];
  const quality = model?.qualityOptions[0]?.key ?? 'standard';
  useEffect(() => {
    if (model && !model.aspectRatios.includes(aspectRatio as never)) setAspectRatio(model.aspectRatios[0]!);
  }, [model, aspectRatio]);
  useEffect(() => setOverrides({}), [templateId]);
  // The user's own template comes with its own format (when the model has it).
  const ownFormat = rules ? template?.recommendedAspectRatio : undefined;
  useEffect(() => {
    if (ownFormat && model?.aspectRatios.includes(ownFormat as never)) setAspectRatio(ownFormat);
    // Only when another template is picked: the user may still change the format afterwards.
  }, [templateId, ownFormat]);

  const spending = useSpending();
  /**
   * Estimated credits per image of a model at the chosen speed and format: the same estimate the
   * API holds (recent token costs + headroom); the real cost is charged afterwards, never more.
   */
  const costFor = (m: AiModelDto | undefined): number => {
    const price = m ? spending.creditPrices.get(m.key) : undefined;
    if (!price) return 0;
    return (price.byAspectRatio[aspectRatio]?.[delivery] ?? price[delivery]) ?? 0;
  };
  const costPerImage = costFor(model);
  /** Estimated credits for a number of images (rounded to tenths). */
  const costOf = (images: number) => roundCredits(costPerImage * images);
  /** Custom plan: price per image in euros at the chosen speed (null = no cost price, can't be used). */
  const eurFor = (m: AiModelDto | undefined): number | null => {
    const price = m ? spending.prices.get(m.key) : undefined;
    if (!price) return null;
    return delivery === 'batch' ? price.batchEur : price.directEur;
  };

  /** The request body part shared by both endpoints. */
  const toSettings = (): GenerationSettings | null => {
    if (!model) return null;
    const content = Object.fromEntries(Object.entries(text).filter(([field, v]) => v.trim() !== '' && textFields[field as 'headline' | 'cta']));
    const chosen = textMode === 'none' || !textFields.offer ? null : offer.build().offer;
    return {
      templateId,
      modelKey: model.key,
      quality,
      aspectRatio,
      text: { mode: textMode, ...(textMode === 'none' ? {} : { content }), ...(chosen ? { offer: chosen, language: offer.language } : {}) },
      overrides,
      ...(prompt.trim() ? { prompt: prompt.trim() } : {}),
      ...(avatarId ? { avatarId } : {}),
      // Only sent after the user ticked "This avatar is me" in the confirm step (PromptBar `confirmSelf`).
      ...(usesSelfAvatar ? { selfConsent: true as const } : {}),
    };
  };

  return {
    models: usableModels,
    templates: templates.data ?? [],
    model,
    template,
    templateId,
    setTemplateId,
    setModelKey,
    aspectRatio,
    setAspectRatio,
    textMode,
    setTextMode,
    textModes,
    textFields,
    /** False when the chosen template is one of the user's own and isn't meant for (all of) these products. */
    fitsProducts: (productIds: readonly string[]) => !rules?.productIds || productIds.every((id) => rules.productIds!.includes(id)),
    offer,
    text,
    setText,
    overrides,
    setOverrides,
    avatarId: avatar?.id ?? null,
    setAvatarId: (id: string | null, isSelf = false) => setAvatar(id ? { id, isSelf } : null),
    usesSelfAvatar,
    prompt,
    setPrompt,
    costPerImage,
    costFor,
    costOf,
    /** True on a custom plan: pay per use at cost, no credit limit. */
    custom: spending.custom,
    eurFor,
    /** Only bulk and carousels can choose Economy (batch). */
    allowsBatch: Boolean(options.batch),
    delivery,
    setDelivery,
    toSettings,
  };
}

export type GenerationSettingsState = ReturnType<typeof useGenerationSettings>;

/** Avatar picker from the avatars module, composed in by the page. */
export type RenderAvatarPicker = (value: string | null, onChange: (avatarId: string | null, isSelf?: boolean) => void) => ReactNode;

/** Models that can take a person's photos/portrait as identity reference (required for your own avatar). */
export const keepsIdentity = (m: AiModelDto) => m.referenceRoles.includes('AVATAR_IDENTITY_REFERENCE');

/** Left-panel settings shared by single and bulk: template, avatar, text on the image, price/deal and the scene. */
export function StudioSettingsFields({
  settings: s,
  price,
  productIds = [],
  renderAvatarPicker,
}: {
  settings: GenerationSettingsState;
  price: PriceContext;
  /** The chosen product(s): the user's own templates may be meant for some products only. */
  productIds?: readonly string[];
  renderAvatarPicker?: RenderAvatarPicker;
}) {
  const t = useTranslations('generation.studio');
  // A price or deal is text on the image: choosing one turns text on; "No text" removes it.
  const activateOffer = () => {
    if (s.textMode === 'none') s.setTextMode(s.textModes.find((mode) => mode !== 'none') ?? 'none');
  };
  const chooseTextMode = (mode: TextMode) => {
    s.setTextMode(mode);
    if (mode === 'none') s.offer.clear();
  };
  return (
    <>
      <PickerField
        label={t('fields.template')}
        closeLabel={t('close')}
        value={s.templateId}
        onChange={s.setTemplateId}
        hint={s.fitsProducts(productIds) ? undefined : t('ownTemplates.notForProduct', { count: productIds.length })}
        options={s.templates.map((tpl) => {
          const fits = !tpl.custom?.productIds || productIds.every((id) => tpl.custom!.productIds!.includes(id));
          return {
            value: tpl.id,
            title: tpl.custom ? t('ownTemplates.title', { name: tpl.name }) : tpl.name,
            description: fits ? tpl.description || (tpl.custom ? t('ownTemplates.description') : '') : t('ownTemplates.notForProduct', { count: productIds.length }),
            imageUrl: tpl.previewUrl,
            ...(tpl.custom ? { icon: <Sparkles aria-hidden className="size-6" /> } : {}),
            disabled: !fits,
          };
        })}
        footer={
          <Link href="/templates" className="text-sm font-medium text-cyc hover:underline">
            {t('ownTemplates.manage')}
          </Link>
        }
      />

      {s.template?.acceptsAvatar && renderAvatarPicker ? <PanelField label={t('fields.avatar')}>{renderAvatarPicker(s.avatarId, s.setAvatarId)}</PanelField> : null}

      {s.textModes.length > 1 || s.textMode !== 'none' ? (
        <PickerField
          label={t('fields.text')}
          closeLabel={t('close')}
          value={s.textMode}
          onChange={(v) => chooseTextMode(v as TextMode)}
          hint={t(`text.${s.textMode}.hint`)}
          options={s.textModes.map((mode) => ({ value: mode, title: t(`text.${mode}.label`), description: t(`text.${mode}.hint`) }))}
        />
      ) : null}
      {s.textMode !== 'none' ? (
        <div className="-mt-2 flex flex-col gap-3">
          {(['headline', 'cta'] as const).filter((field) => s.textFields[field]).map((field) => (
            <Fragment key={field}>
              <TextField
                label={t(`text.${field}`)}
                placeholder={t(`text.${field}Placeholder`)}
                maxLength={TEXT_LIMITS[field]}
                value={s.text[field]}
                onChange={(e) => s.setText((prev) => ({ ...prev, [field]: e.target.value }))}
              />
              {/* Suggestions need one product to read (single image only). */}
              {field === 'headline' && price.mode === 'single' ? (
                <HeadlineSuggest
                  productId={price.productId}
                  language={s.offer.language}
                  onPick={(headline) => s.setText((prev) => ({ ...prev, headline }))}
                />
              ) : null}
            </Fragment>
          ))}
        </div>
      ) : null}

      {s.textFields.offer && s.textModes.some((mode) => mode !== 'none') ? <OfferFields state={s.offer} price={price} onActivate={activateOffer} /> : null}

      <SceneFields settings={s} />
    </>
  );
}

/** Style, lighting, camera, lens, composition, setting and pose: "Automatic" keeps the template's choice. */
function SceneFields({ settings: s }: { settings: GenerationSettingsState }) {
  const t = useTranslations('generation.studio');
  if (!s.template || s.template.overridable.length === 0) return null;
  const template = s.template;
  const changed = template.overridable.filter((category) => s.overrides[category]).length;
  // Folded until needed: most images are fine on "Automatic", and seven pickers at once is a lot to read.
  return (
    <details open={changed > 0} className="group rounded-[var(--radius-control)] ring-1 ring-line">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-3.5 py-3 text-sm font-medium [&::-webkit-details-marker]:hidden">
        <span className="flex flex-col">
          {t('sceneGroup')}
          <span className="text-xs font-normal text-ink-muted">{changed > 0 ? t('sceneChanged', { count: changed }) : t('sceneAutomatic')}</span>
        </span>
        <ChevronDown aria-hidden className="size-4 shrink-0 text-ink-muted transition-transform group-open:rotate-180" />
      </summary>
      <div className="flex flex-col gap-4 px-3.5 pb-3.5">
        <SceneFieldList settings={s} />
      </div>
    </details>
  );
}

function SceneFieldList({ settings: s }: { settings: GenerationSettingsState }) {
  const template = s.template!;
  return template.overridable.map((category) => (
    <ScenePresetField
      key={category}
      category={category}
      fallbackKey={template.defaults[category]}
      allowedKeys={template.custom?.allowed[category]}
      own={Boolean(template.custom)}
      value={s.overrides[category] ?? ''}
      onChange={(value) => {
        const next = { ...s.overrides };
        if (value) next[category] = value;
        else delete next[category];
        s.setOverrides(next);
      }}
    />
  ));
}

/** One scene choice as a picker with example images; "" = automatic (the template's choice). */
export function ScenePresetField({
  category,
  fallbackKey,
  allowedKeys,
  own = false,
  value,
  onChange,
}: {
  category: SceneCategory;
  fallbackKey?: string;
  /** The user's own template: only the options it links. */
  allowedKeys?: readonly string[];
  /** The user's own template: "Automatic" without a default leaves it to their prompt. */
  own?: boolean;
  value: string;
  onChange: (value: string) => void;
}) {
  const t = useTranslations('generation.studio.scene');
  const tc = useTranslations('generation.studio');
  const library = usePromptLibrary();
  const presets = (library.data?.[category] ?? []).filter((p) => !allowedKeys || allowedKeys.includes(p.key));
  const fallback = presets.find((p) => p.key === fallbackKey);
  return (
    <PickerField
      label={t(`categories.${category}`)}
      closeLabel={tc('close')}
      value={value}
      onChange={onChange}
      options={[
        {
          value: '',
          title: fallback ? t('automaticWith', { label: fallback.label }) : t('automatic'),
          description: own ? t(fallback ? 'ownDefaultHint' : 'ownAutomaticHint') : t('automaticHint'),
          imageUrl: fallback?.previewUrl ?? null,
          icon: <Sparkles aria-hidden className="size-6" />,
        },
        ...presets.map((preset) => ({ value: preset.key, title: preset.label, description: preset.description, imageUrl: preset.previewUrl })),
      ]}
    />
  );
}

/**
 * Shared credits read (same cache entry as the top-bar badge). On a custom plan there's no credit
 * limit, so this is Infinity and every "cost > available" check passes (the API checks the cap).
 */
export function useAvailableCredits(): number {
  const credits = useQuery({ queryKey: CREDITS_QUERY_KEY, queryFn: () => apiFetch<CreditBalanceDto>(CREDITS_API) });
  if (credits.data?.funding === 'custom') return Number.POSITIVE_INFINITY;
  return credits.data?.available ?? 0;
}

/** How the user pays: credits, or a custom plan with euro prices per model. */
export function useSpending(): {
  custom: boolean;
  prices: Map<string, { directEur: number; batchEur: number }>;
  creditPrices: Map<string, CreditPriceDto>;
} {
  const credits = useQuery({ queryKey: CREDITS_QUERY_KEY, queryFn: () => apiFetch<CreditBalanceDto>(CREDITS_API) });
  const custom = credits.data?.funding === 'custom';
  const creditList = useQuery({
    queryKey: CREDIT_PRICES_QUERY_KEY,
    queryFn: () => apiFetch<CreditPriceDto[]>(CREDIT_PRICES_API),
    enabled: credits.data !== undefined && !custom,
    staleTime: 60_000,
  });
  const creditPrices = useMemo(() => new Map((creditList.data ?? []).map((p) => [p.modelKey, p])), [creditList.data]);
  const plan = useQuery({
    queryKey: CUSTOM_PLAN_QUERY_KEY,
    queryFn: () => apiFetch<CustomPlanUsageDto>(CUSTOM_PLAN_API),
    enabled: custom,
    staleTime: 60_000,
  });
  const prices = useMemo(() => new Map((plan.data?.prices ?? []).map((p) => [p.modelKey, p])), [plan.data]);
  return { custom, prices, creditPrices };
}

/** Maps API errors to the Studio's own wording. */
export function useSubmitErrorMessage() {
  const t = useTranslations('generation.studio');
  return (error: unknown): string => {
    // Custom plan over its monthly cap: the server's message names the limit.
    if (error instanceof ApiError && error.code === 'PAYMENT_REQUIRED' && error.details?.reason === 'monthly_cap') return error.message;
    if (error instanceof ApiError && error.code === 'PAYMENT_REQUIRED') return t('notEnoughCredits');
    if (error instanceof ApiError && error.code === 'RATE_LIMITED') return t('rateLimited');
    return error instanceof Error ? error.message : String(error);
  };
}

export function PanelField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-semibold">{label}</span>
      {children}
    </div>
  );
}
