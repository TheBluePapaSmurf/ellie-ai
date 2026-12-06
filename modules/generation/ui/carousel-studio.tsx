'use client';

import { useMutation } from '@tanstack/react-query';
import { GalleryHorizontalEnd, Loader2, RotateCcw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useState, type ReactNode } from 'react';
import { CarouselLanguage, CarouselPlan, type SlideTextMode } from '@ellie/mod-prompt-engine/contracts';
import { PRODUCT_CAROUSEL_TEMPLATE_ID, findTemplate } from '@ellie/mod-templates/contracts';
import { Button, PickerField, apiFetch } from '@ellie/ui';
import { CAROUSELS_API } from '../contracts';
import { CarouselPlanEditor } from './carousel-plan-editor';
import { GenerationResults } from './generation-results';
import { PromptBar } from './prompt-bar';
import { OfferFields, useOfferProblem, useStandardPrice, type PriceContext } from './offer-fields';
import { PanelField, ScenePresetField, type RenderAvatarPicker, useAvailableCredits, useGenerationSettings, useSubmitErrorMessage } from './settings-form';
import { StudioWorkspace } from './studio-workspace';
import { useCreateCarousel } from './use-generation';

const SLIDES = 3;
const TEMPLATE = findTemplate(PRODUCT_CAROUSEL_TEMPLATE_ID)!;

export interface CarouselStudioProps {
  renderProductPicker: (value: string | null, onChange: (productId: string) => void) => ReactNode;
  renderAvatarPicker?: RenderAvatarPicker;
}

/**
 * Product carousels in two steps: the AI plans the story (problem → solution → buy now) for free,
 * the user adjusts the copy, then the three slides are generated with a credit preview.
 */
export function CarouselStudio({ renderProductPicker, renderAvatarPicker }: CarouselStudioProps) {
  const t = useTranslations('generation.carousel');
  const ts = useTranslations('generation.studio');
  const settings = useGenerationSettings({ avatarWithoutTemplate: true, batch: true });
  const available = useAvailableCredits();
  const toMessage = useSubmitErrorMessage();
  const create = useCreateCarousel();
  const [productId, setProductId] = useState<string | null>(null);
  const [language, setLanguage] = useState<CarouselLanguage>('nl');
  const [textMode, setTextMode] = useState<SlideTextMode>('overlay');
  const [styles, setStyles] = useState('');
  const [lighting, setLighting] = useState('');
  const [plan, setPlan] = useState<CarouselPlan | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [jobId, setJobId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { setAspectRatio, avatarId, setAvatarId, usesSelfAvatar } = settings;

  const price: PriceContext = { mode: 'single', productId, standardPriceCents: useStandardPrice(productId) };
  const offerProblem = useOfferProblem(settings.offer, price);
  const { setLanguage: setOfferLanguage } = settings.offer;
  // Deal wording ("1+1 GRATIS") follows the carousel's language.
  useEffect(() => setOfferLanguage(language), [language, setOfferLanguage]);
  const offer = settings.offer.build().offer;

  // Carousels read best in 3:4 (the TikTok photo-carousel format).
  useEffect(() => setAspectRatio('3:4'), [setAspectRatio]);

  const planning = useMutation({
    mutationFn: () =>
      apiFetch<CarouselPlan>(`${CAROUSELS_API}/plan`, {
        method: 'POST',
        json: { productId, language, direction: settings.prompt.trim() || undefined, avatarId: avatarId ?? undefined, ...(offer ? { offer } : {}) },
      }),
    onSuccess: (next) => {
      setPlan(next);
      setErrors({});
      setJobId(null);
    },
    onError: (e) => setError(toMessage(e)),
  });

  const runPlanning = () => {
    setError(null);
    if (!productId) return setError(ts('chooseProduct'));
    if (offerProblem) return setError(offerProblem);
    planning.mutate();
  };

  const validate = () => {
    if (!productId) return ts('chooseProduct');
    if (offerProblem) return offerProblem;
    if (!plan) return t('planFirst');
    const parsed = CarouselPlan.safeParse(plan);
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.map((i) => [i.path.join('.'), i.message])));
      return t('fixPlan');
    }
    setErrors({});
    if (settings.costPerImage * SLIDES > available) return ts('notEnoughCredits');
    return null;
  };

  async function generate() {
    if (!productId || !plan || !settings.model) return;
    setError(null);
    try {
      const overrides = { ...(styles ? { styles } : {}), ...(lighting ? { lighting } : {}) };
      const job = await create.mutateAsync({
        productId,
        plan: CarouselPlan.parse(plan),
        ...(avatarId ? { avatarId } : {}),
        ...(usesSelfAvatar ? { selfConsent: true as const } : {}),
        modelKey: settings.model.key,
        aspectRatio: settings.aspectRatio,
        ...(Object.keys(overrides).length ? { overrides } : {}),
        ...(offer ? { offer } : {}),
        delivery: settings.delivery,
        textMode,
      });
      setJobId(job.id);
    } catch (e) {
      setError(toMessage(e));
    }
  }

  const showEditor = plan && !jobId;
  const stage = planning.isPending ? (
    <div role="status" className="flex h-full flex-col items-center justify-center gap-3 text-center">
      <Loader2 aria-hidden className="size-7 animate-spin text-cyc" />
      <h2 className="font-display text-2xl font-semibold">{t('planningTitle')}</h2>
      <p className="max-w-sm text-ink-muted">{t('planningBody')}</p>
    </div>
  ) : showEditor ? (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-semibold">{t('reviewTitle')}</h2>
          <p className="text-sm text-ink-muted">{t('reviewBody')}</p>
        </div>
        <Button variant="secondary" size="sm" onClick={runPlanning}>
          <RotateCcw aria-hidden className="size-4" />
          {t('planAgain')}
        </Button>
      </div>
      <CarouselPlanEditor plan={plan} onChange={setPlan} errors={errors} showPersona={!avatarId} />
    </div>
  ) : (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {jobId && plan ? (
        <div className="flex justify-end">
          <Button variant="secondary" size="sm" onClick={() => setJobId(null)}>
            {t('editPlan')}
          </Button>
        </div>
      ) : null}
      <div className="min-h-0 flex-1">
        <GenerationResults
          jobId={jobId}
          fallbackType="carousel"
          empty={
            <>
              <GalleryHorizontalEnd aria-hidden className="size-8 text-ink-muted" />
              <h2 className="font-display text-2xl font-semibold">{t('emptyTitle')}</h2>
              <p className="max-w-md text-ink-muted">{t('emptyBody')}</p>
            </>
          }
        />
      </div>
    </div>
  );

  return (
    <StudioWorkspace
      title={ts('title')}
      panel={
        <>
          {renderProductPicker(productId, (id) => {
            if (id !== productId) setPlan(null);
            setProductId(id);
          })}
          <PickerField
            label={t('focus')}
            closeLabel={ts('close')}
            value="product"
            onChange={() => undefined}
            options={[
              { value: 'product', title: t('focusProduct'), description: t('focusProductHint') },
              { value: 'deal', title: t('focusDeal'), description: t('comingSoon'), disabled: true },
            ]}
          />
          {renderAvatarPicker ? <PanelField label={ts('fields.avatar')}>{renderAvatarPicker(avatarId, setAvatarId)}</PanelField> : null}
          <PickerField
            label={t('language')}
            closeLabel={ts('close')}
            value={language}
            onChange={(v) => setLanguage(v as CarouselLanguage)}
            hint={t('languageHint')}
            options={CarouselLanguage.options.map((lang) => ({ value: lang, title: t(`languages.${lang}`) }))}
          />
          <PickerField
            label={t('textMode')}
            closeLabel={ts('close')}
            value={textMode}
            onChange={(v) => setTextMode(v as SlideTextMode)}
            options={[
              { value: 'overlay', title: t('textOverlay'), description: t('textOverlayHint') },
              { value: 'in-model', title: t('textInModel'), description: t('textInModelHint') },
            ]}
          />
          <OfferFields state={settings.offer} price={price} hideLanguage note={t('offerOnLastSlide')} />
          <ScenePresetField category="styles" fallbackKey={TEMPLATE.defaults.styles} value={styles} onChange={setStyles} />
          <ScenePresetField category="lighting" fallbackKey={TEMPLATE.defaults.lighting} value={lighting} onChange={setLighting} />
          <p className="text-xs text-ink-muted">{t('sceneByAi')}</p>
        </>
      }
      stage={stage}
      promptBar={
        <PromptBar
          settings={settings}
          imageCount={SLIDES}
          cost={settings.costPerImage * SLIDES}
          available={available}
          pending={create.isPending}
          error={error}
          validate={validate}
          onConfirm={() => void generate()}
          confirmSelf={usesSelfAvatar}
          generateLabel={t('generate')}
          placeholder={t('placeholder')}
          step={!plan || jobId ? { label: plan ? t('planNew') : t('planButton'), pendingLabel: t('planning'), pending: planning.isPending, run: runPlanning } : undefined}
        />
      }
    />
  );
}
