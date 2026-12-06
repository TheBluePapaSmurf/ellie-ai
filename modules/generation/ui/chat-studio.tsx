'use client';

import { useMutation } from '@tanstack/react-query';
import { Loader2, MessageCircle, RotateCcw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useState, type ReactNode } from 'react';
import { CarouselLanguage, ChatScript, formatOffer } from '@ellie/mod-prompt-engine/contracts';
import { Button, PickerField, apiFetch } from '@ellie/ui';
import { CHATS_API, MAX_SINGLE_COUNT } from '../contracts';
import { ChatScriptEditor } from './chat-script-editor';
import { GenerationResults } from './generation-results';
import { OfferFields, useOfferProblem, useStandardPrice, type PriceContext } from './offer-fields';
import { BarSelect, PromptBar } from './prompt-bar';
import { useAvailableCredits, useGenerationSettings, useSubmitErrorMessage } from './settings-form';
import { StudioWorkspace } from './studio-workspace';
import { useCreateChat } from './use-generation';

export interface ChatStudioProps {
  renderProductPicker: (value: string | null, onChange: (productId: string) => void) => ReactNode;
}

/**
 * WhatsApp chats in two steps: the AI writes a conversation between two friends for free (one is
 * jealous, the other shares the deal and points to the cart), the user adjusts it, then the image
 * model draws it as a chat screenshot with the product card in it.
 */
export function ChatStudio({ renderProductPicker }: ChatStudioProps) {
  const t = useTranslations('generation.chat');
  const ts = useTranslations('generation.studio');
  const settings = useGenerationSettings();
  const available = useAvailableCredits();
  const toMessage = useSubmitErrorMessage();
  const create = useCreateChat();
  const [productId, setProductId] = useState<string | null>(null);
  const [language, setLanguage] = useState<CarouselLanguage>('nl');
  const [count, setCount] = useState(1);
  const [script, setScript] = useState<ChatScript | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [jobId, setJobId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { setAspectRatio } = settings;

  const standardPrice = useStandardPrice(productId);
  const price: PriceContext = { mode: 'single', productId, standardPriceCents: standardPrice };
  const offerProblem = useOfferProblem(settings.offer, price);
  const { setLanguage: setOfferLanguage } = settings.offer;
  // Deal wording ("1+1 GRATIS") follows the chat's language.
  useEffect(() => setOfferLanguage(language), [language, setOfferLanguage]);
  const offer = settings.offer.build().offer;
  const priced = offer ? formatOffer(offer, standardPrice ?? null, language) : null;
  const cardPrice = priced?.ok ? priced.text : null;

  // A chat screenshot is a full phone screen.
  useEffect(() => setAspectRatio('9:16'), [setAspectRatio]);

  const writing = useMutation({
    mutationFn: () =>
      apiFetch<ChatScript>(`${CHATS_API}/plan`, {
        method: 'POST',
        json: { productId, language, direction: settings.prompt.trim() || undefined, ...(offer ? { offer } : {}) },
      }),
    onSuccess: (next) => {
      setScript(next);
      setErrors({});
      setJobId(null);
    },
    onError: (e) => setError(toMessage(e)),
  });

  const runWriting = () => {
    setError(null);
    if (!productId) return setError(ts('chooseProduct'));
    if (offerProblem) return setError(offerProblem);
    writing.mutate();
  };

  const cost = settings.costPerImage * count;
  const validate = () => {
    if (!productId) return ts('chooseProduct');
    if (offerProblem) return offerProblem;
    if (!script) return t('writeFirst');
    const parsed = ChatScript.safeParse(script);
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.map((i) => [i.path.join('.'), i.message])));
      return t('fixChat');
    }
    setErrors({});
    if (cost > available) return ts('notEnoughCredits');
    return null;
  };

  async function generate() {
    if (!productId || !script || !settings.model) return;
    setError(null);
    try {
      const job = await create.mutateAsync({
        productId,
        script: ChatScript.parse(script),
        modelKey: settings.model.key,
        aspectRatio: settings.aspectRatio,
        ...(offer ? { offer } : {}),
        count,
      });
      setJobId(job.id);
    } catch (e) {
      setError(toMessage(e));
    }
  }

  const stage = writing.isPending ? (
    <div role="status" className="flex h-full flex-col items-center justify-center gap-3 text-center">
      <Loader2 aria-hidden className="size-7 animate-spin text-cyc" />
      <h2 className="font-display text-2xl font-semibold">{t('writingTitle')}</h2>
      <p className="max-w-sm text-ink-muted">{t('writingBody')}</p>
    </div>
  ) : script && !jobId ? (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-semibold">{t('reviewTitle')}</h2>
          <p className="text-sm text-ink-muted">{t('reviewBody')}</p>
        </div>
        <Button variant="secondary" size="sm" onClick={runWriting}>
          <RotateCcw aria-hidden className="size-4" />
          {t('writeAgain')}
        </Button>
      </div>
      <div className="min-h-0 flex-1">
        <ChatScriptEditor script={script} onChange={setScript} errors={errors} cardPrice={cardPrice} />
      </div>
    </div>
  ) : (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {jobId && script ? (
        <div className="flex justify-end">
          <Button variant="secondary" size="sm" onClick={() => setJobId(null)}>
            {t('editChat')}
          </Button>
        </div>
      ) : null}
      <div className="min-h-0 flex-1">
        <GenerationResults
          jobId={jobId}
          fallbackType="chat"
          empty={
            <>
              <MessageCircle aria-hidden className="size-8 text-ink-muted" />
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
            if (id !== productId) setScript(null);
            setProductId(id);
          })}
          <PickerField
            label={t('language')}
            closeLabel={ts('close')}
            value={language}
            onChange={(v) => setLanguage(v as CarouselLanguage)}
            hint={t('languageHint')}
            options={CarouselLanguage.options.map((lang) => ({ value: lang, title: t(`languages.${lang}`) }))}
          />
          <OfferFields state={settings.offer} price={price} hideLanguage note={t('offerOnCard')} />
          <p className="text-xs text-ink-muted">{t('drawnByAi')}</p>
        </>
      }
      stage={stage}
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
          generateLabel={t('generate', { count })}
          placeholder={t('placeholder')}
          step={!script || jobId ? { label: script ? t('writeNew') : t('writeButton'), pendingLabel: t('writing'), pending: writing.isPending, run: runWriting } : undefined}
          extraControl={
            <BarSelect label={ts('promptBar.count')} value={count} onChange={(v) => setCount(Number(v))}>
              {Array.from({ length: MAX_SINGLE_COUNT }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>
                  {ts('promptBar.images', { count: n })}
                </option>
              ))}
            </BarSelect>
          }
        />
      }
    />
  );
}
