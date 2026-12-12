'use client';

import { useMutation } from '@tanstack/react-query';
import { GalleryHorizontalEnd, Loader2, RotateCcw, Shuffle } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useState, type ReactNode } from 'react';
import {
  CarouselLanguage,
  MAX_PAID_POST_SLIDES,
  POST_ANGLES,
  PRODUCT_SHOTS,
  PostPlan,
  checkPostPlan,
  paidPostSlides,
  type PostAngle,
  type PostSlideCount,
  type PostTemplateId,
  type ProductShot,
} from '@ellie/mod-prompt-engine/contracts';
import { Button, PickerField, apiFetch } from '@ellie/ui';
import { POSTS_API, type PostPlanDto } from '../contracts';
import { GenerationResults } from './generation-results';
import { OfferFields, useOfferProblem, useStandardPrice, type PriceContext } from './offer-fields';
import { PostPlanEditor } from './post-plan-editor';
import { PromptBar } from './prompt-bar';
import { PanelField, type RenderAvatarPicker, useAvailableCredits, useGenerationSettings, useSubmitErrorMessage } from './settings-form';
import { StudioWorkspace } from './studio-workspace';
import { useCreatePost, usePostTemplates } from './use-generation';

const AUTO = '';

export interface PostStudioProps {
  renderProductPicker: (value: string | null, onChange: (productId: string) => void) => ReactNode;
  renderAvatarPicker?: RenderAvatarPicker;
  /** Preselected template (the WhatsApp page opens with the chat template). */
  initialTemplate?: PostTemplateId;
}

/**
 * One post of the post templates (verhaal, meme, chat, …) in two steps: Ellie chooses what the
 * user left on "Automatic" (template, 2 or 3 slides, product shot) and writes the post for free;
 * the user adjusts the words, then the slides are made with a credit preview. Ellie sets all
 * text on the images; a chat slide is drawn by Ellie and costs nothing (unless it shares a photo).
 */
export function PostStudio({ renderProductPicker, renderAvatarPicker, initialTemplate }: PostStudioProps) {
  const t = useTranslations('generation.post');
  const ts = useTranslations('generation.studio');
  const settings = useGenerationSettings({ avatarWithoutTemplate: true, batch: true });
  const available = useAvailableCredits();
  const toMessage = useSubmitErrorMessage();
  const templates = usePostTemplates();
  const create = useCreatePost();
  const [productId, setProductId] = useState<string | null>(null);
  const [language, setLanguage] = useState<CarouselLanguage>('nl');
  const [templateId, setTemplateId] = useState<string>(initialTemplate ?? AUTO);
  const [slideCount, setSlideCount] = useState<string>(AUTO);
  const [productShot, setProductShot] = useState<string>(AUTO);
  const [angle, setAngle] = useState<string>(AUTO);
  const [post, setPost] = useState<PostPlanDto | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [jobId, setJobId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { setAspectRatio, avatarId, setAvatarId, usesSelfAvatar } = settings;

  const price: PriceContext = { mode: 'single', productId, standardPriceCents: useStandardPrice(productId) };
  const offerProblem = useOfferProblem(settings.offer, price);
  const { setLanguage: setOfferLanguage } = settings.offer;
  useEffect(() => setOfferLanguage(language), [language, setOfferLanguage]);
  const offer = settings.offer.build().offer;

  // Posts are TikTok photo posts: always 9:16.
  useEffect(() => setAspectRatio('9:16'), [setAspectRatio]);

  const slides = post ? paidPostSlides(post.choice.templateId, post.choice.slideCount, post.plan) : MAX_PAID_POST_SLIDES;
  const cost = settings.costOf(slides);

  const planning = useMutation({
    mutationFn: () =>
      apiFetch<PostPlanDto>(`${POSTS_API}/plan`, {
        method: 'POST',
        json: {
          productId,
          language,
          ...(templateId ? { templateId } : {}),
          ...(slideCount ? { slideCount: Number(slideCount) as PostSlideCount } : {}),
          ...(productShot ? { productShot: productShot as ProductShot } : {}),
          ...(angle ? { angle: angle as PostAngle } : {}),
          direction: settings.prompt.trim() || undefined,
          avatarId: avatarId ?? undefined,
          ...(offer ? { offer } : {}),
        },
      }),
    onSuccess: (next) => {
      setPost(next);
      setProblems([]);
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
    if (!post) return t('planFirst');
    const parsed = PostPlan.safeParse(post.plan);
    const found = parsed.success ? checkPostPlan(parsed.data, post.choice) : parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
    setProblems(found);
    if (found.length) return t('fixPlan');
    if (cost > available) return ts('notEnoughCredits');
    return null;
  };

  async function generate() {
    if (!productId || !post || !settings.model) return;
    setError(null);
    try {
      const job = await create.mutateAsync({
        productId,
        choice: post.choice,
        plan: PostPlan.parse(post.plan),
        language: post.language,
        modelKey: settings.model.key,
        delivery: settings.delivery,
        ...(avatarId ? { avatarId } : {}),
        ...(usesSelfAvatar ? { selfConsent: true as const } : {}),
        ...(post.offer ? { offer: post.offer } : {}),
      });
      setJobId(job.id);
    } catch (e) {
      setError(toMessage(e));
    }
  }

  const templateName = (id: string) => templates.data?.find((x) => x.id === id)?.name ?? id;
  const auto = { icon: <Shuffle aria-hidden className="size-5" /> };
  const showEditor = post && !jobId;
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
          <h2 className="font-display text-xl font-semibold">
            {t('reviewTitle', { template: templateName(post.choice.templateId), slides: post.choice.slideCount })}
          </h2>
          <p className="text-sm text-ink-muted">{t('reviewBody', { shot: t(`shotNames.${post.choice.productShot}`) })}
            {post.choice.angle ? ` ${t('reviewAngle', { angle: t(`angleNames.${post.choice.angle}`) })}` : null}</p>
        </div>
        <Button variant="secondary" size="sm" onClick={runPlanning}>
          <RotateCcw aria-hidden className="size-4" />
          {t('planAgain')}
        </Button>
      </div>
      <PostPlanEditor post={post} problems={problems} onChange={(plan) => setPost({ ...post, plan })} />
    </div>
  ) : (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {jobId && post ? (
        <div className="flex justify-end">
          <Button variant="secondary" size="sm" onClick={() => setJobId(null)}>
            {t('editPlan')}
          </Button>
        </div>
      ) : null}
      <div className="min-h-0 flex-1">
        <GenerationResults
          jobId={jobId}
          fallbackType="post"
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

  // A different choice needs a new post.
  const change = (set: (v: string) => void) => (v: string) => {
    set(v);
    setPost(null);
  };

  return (
    <StudioWorkspace
      title={ts('title')}
      panel={
        <>
          {renderProductPicker(productId, (id) => {
            if (id !== productId) setPost(null);
            setProductId(id);
          })}
          <PickerField
            label={t('template')}
            closeLabel={ts('close')}
            value={templateId}
            onChange={change(setTemplateId)}
            hint={t('templateHint')}
            options={[
              { value: AUTO, title: t('automatic'), description: t('automaticTemplate'), ...auto },
              ...(templates.data ?? []).map((tpl) => ({ value: tpl.id, title: tpl.name, description: t(`templateHints.${tpl.id}`) })),
            ]}
          />
          <PickerField
            label={t('slides')}
            closeLabel={ts('close')}
            value={slideCount}
            onChange={change(setSlideCount)}
            options={[
              { value: AUTO, title: t('automatic'), description: t('automaticSlides'), ...auto },
              { value: '2', title: t('slideCount', { count: 2 }) },
              { value: '3', title: t('slideCount', { count: 3 }) },
            ]}
          />
          <PickerField
            label={t('productShot')}
            closeLabel={ts('close')}
            value={productShot}
            onChange={change(setProductShot)}
            hint={t('productShotHint')}
            options={[{ value: AUTO, title: t('automatic'), description: t('automaticShot'), ...auto }, ...PRODUCT_SHOTS.map((shot) => ({ value: shot, title: t(`shotNames.${shot}`) }))]}
          />
          <PickerField
            label={t('angle')}
            closeLabel={ts('close')}
            value={angle}
            onChange={change(setAngle)}
            hint={t('angleHint')}
            options={[
              { value: AUTO, title: t('automatic'), description: t('automaticAngle'), ...auto },
              ...POST_ANGLES.map((a) => ({ value: a, title: t(`angleNames.${a}`), description: t(`angleHints.${a}`) })),
            ]}
          />
          {renderAvatarPicker ? <PanelField label={ts('fields.avatar')}>{renderAvatarPicker(avatarId, setAvatarId)}</PanelField> : null}
          <PickerField
            label={t('language')}
            closeLabel={ts('close')}
            value={language}
            onChange={(v) => change(setLanguage as (v: string) => void)(v)}
            hint={t('languageHint')}
            options={CarouselLanguage.options.map((lang) => ({ value: lang, title: t(`languages.${lang}`) }))}
          />
          <OfferFields state={settings.offer} price={price} hideLanguage note={t('offerNote')} />
        </>
      }
      stage={stage}
      promptBar={
        <PromptBar
          settings={settings}
          imageCount={slides}
          cost={cost}
          available={available}
          pending={create.isPending}
          error={error}
          validate={validate}
          onConfirm={() => void generate()}
          confirmSelf={usesSelfAvatar}
          fixedFormat
          generateLabel={t('generate', { count: slides })}
          placeholder={t('placeholder')}
          step={!post || jobId ? { label: post ? t('planNew') : t('planButton'), pendingLabel: t('planning'), pending: planning.isPending, run: runPlanning } : undefined}
        />
      }
    />
  );
}
