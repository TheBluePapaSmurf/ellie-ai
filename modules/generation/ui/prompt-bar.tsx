'use client';

import { Loader2, Mic, Sparkles, Square } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Button, FormError, cn } from '@ellie/ui';
import { roundCredits } from '@ellie/mod-credits/contracts';
import { MAX_PROMPT_LENGTH } from '../contracts';
import type { GenerationSettingsState } from './settings-form';
import { useVoiceInput } from './use-voice-input';

export interface PromptBarProps {
  settings: GenerationSettingsState;
  /** Extra control next to model and format (e.g. number of images). */
  extraControl?: ReactNode;
  imageCount: number;
  cost: number;
  available: number;
  pending: boolean;
  error: string | null;
  /** Checks the request before the credit preview; returns a message when something is missing. */
  validate: () => string | null;
  onConfirm: () => void;
  /** Label of the Generate button (default: "Generate N images"). */
  generateLabel?: string;
  /** Placeholder of the prompt field. */
  placeholder?: string;
  /**
   * A free first step shown instead of Generate (e.g. "Plan carousel"): runs at once, no credit
   * preview. When it is set, Generate isn't offered.
   */
  step?: { label: string; pendingLabel: string; pending: boolean; run: () => void };
  /** The user's own avatar is used: the confirm step asks "This avatar is me" before Generate. */
  confirmSelf?: boolean;
  /** The format is fixed (posts are always 9:16): no format choice. */
  fixedFormat?: boolean;
}

/**
 * The Studio's prompt box: a growing text field with voice input, model / format / amount, and a
 * two-step Generate (first a credit preview, then confirm).
 */
export function PromptBar({ settings: s, extraControl, imageCount, cost, available, pending, error, validate, onConfirm, generateLabel, placeholder, step, confirmSelf = false, fixedFormat = false }: PromptBarProps) {
  const t = useTranslations('generation.studio.promptBar');
  const [confirming, setConfirming] = useState(false);
  const [isMe, setIsMe] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);

  const voice = useVoiceInput((spoken) =>
    s.setPrompt((current) => (current.trim() ? `${current.trimEnd()} ${spoken}` : spoken).slice(0, MAX_PROMPT_LENGTH)),
  );

  // Grow with the text up to 40% of the window, then scroll inside the field.
  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = 'auto';
    const max = Math.round(window.innerHeight * 0.4);
    el.style.height = `${Math.min(el.scrollHeight, max)}px`;
    el.style.overflowY = el.scrollHeight > max ? 'auto' : 'hidden';
  }, [s.prompt]);

  // Any change to what would be generated cancels a pending confirmation.
  useEffect(() => setConfirming(false), [cost, imageCount, s.prompt, confirmSelf, s.delivery]);
  // "This avatar is me" is asked again for every generation.
  useEffect(() => setIsMe(false), [confirming]);

  const askToConfirm = () => {
    if (step) {
      setProblem(null);
      if (!step.pending) step.run();
      return;
    }
    const message = validate();
    setProblem(message);
    if (!message) setConfirming(true);
  };

  const remaining = roundCredits(available - cost);
  const format = useFormatter();
  const eur = (value: number) => format.number(value, { style: 'currency', currency: 'EUR', maximumFractionDigits: value < 1 ? 3 : 2 });
  const perImageEur = s.eurFor(s.model);
  return (
    <div className="flex flex-col gap-3 rounded-[var(--radius-panel)] bg-surface p-4 shadow-[0_16px_40px_-20px_rgba(27,29,42,0.35)] ring-1 ring-line">
      <label htmlFor="studio-prompt" className="text-sm font-semibold">
        {t('label')}
      </label>
      <div className="flex items-end gap-2">
        <textarea
          id="studio-prompt"
          ref={field}
          rows={2}
          maxLength={MAX_PROMPT_LENGTH}
          value={s.prompt}
          placeholder={placeholder ?? t('placeholder')}
          onChange={(e) => s.setPrompt(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              askToConfirm();
            }
          }}
          className="min-h-14 flex-1 resize-none bg-transparent text-[0.9375rem] leading-relaxed placeholder:text-ink-muted focus:outline-none"
        />
        {voice.supported ? (
          <button
            type="button"
            onClick={() => (voice.state === 'recording' ? voice.stop() : void voice.start())}
            disabled={voice.state === 'transcribing'}
            aria-label={voice.state === 'recording' ? t('voiceStop') : t('voiceStart')}
            title={voice.state === 'recording' ? t('voiceStop') : t('voiceStart')}
            className={cn(
              'flex h-10 shrink-0 items-center gap-2 rounded-full px-3 text-sm font-medium ring-1 transition-colors',
              voice.state === 'recording' ? 'bg-danger text-white ring-danger' : 'text-ink-muted ring-line hover:text-ink hover:ring-ink-muted/50',
            )}
          >
            {voice.state === 'transcribing' ? (
              <Loader2 aria-hidden className="size-4 animate-spin" />
            ) : voice.state === 'recording' ? (
              <>
                <Square aria-hidden className="size-3.5 fill-current" />
                <span className="tabular-nums">
                  {Math.floor(voice.seconds / 60)}:{String(voice.seconds % 60).padStart(2, '0')}
                </span>
              </>
            ) : (
              <Mic aria-hidden className="size-4" />
            )}
          </button>
        ) : null}
      </div>
      <p role="status" className="sr-only">
        {voice.state === 'recording' ? t('voiceRecording') : voice.state === 'transcribing' ? t('voiceTranscribing') : ''}
      </p>
      {voice.error ? <FormError message={t(voice.error === 'denied' ? 'voiceDenied' : 'voiceFailed')} /> : null}

      <div className="flex flex-wrap items-end gap-3 border-t border-line pt-3">
        {confirming ? (
          <>
            {confirmSelf ? (
              <label className="flex basis-full items-start gap-2 rounded-[var(--radius-control)] bg-backdrop p-3 text-sm">
                <input type="checkbox" checked={isMe} onChange={(e) => setIsMe(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-[var(--color-cyc)]" />
                <span>
                  <span className="font-semibold">{t('selfConfirm')}</span> <span className="text-ink-muted">{t('selfConfirmHint')}</span>
                </span>
              </label>
            ) : null}
            <p className="mr-auto text-sm" role="status">
              {s.custom ? (
                <>
                  <span className="font-semibold">
                    {t('confirmCostEur', { count: imageCount, eur: perImageEur === null ? '—' : eur(perImageEur * imageCount) })}
                  </span>
                  <span className="block text-ink-muted">{t('confirmCustom')}</span>
                </>
              ) : (
                <>
                  <span className="font-semibold">{t('confirmCost', { count: imageCount, cost })}</span>
                  <span className="block text-ink-muted tabular-nums">{t('confirmRemaining', { remaining })}</span>
                </>
              )}
              {s.allowsBatch && s.delivery === 'batch' ? <span className="block text-ink-muted">{t('batchNote')}</span> : null}
            </p>
            <Button variant="secondary" onClick={() => setConfirming(false)}>
              {t('cancel')}
            </Button>
            <Button
              autoFocus={!confirmSelf}
              disabled={pending || (confirmSelf && !isMe)}
              onClick={() => {
                setConfirming(false);
                onConfirm();
              }}
            >
              <Sparkles aria-hidden className="size-4" />
              {t('confirm')}
            </Button>
          </>
        ) : (
          <>
            <BarSelect label={t('model')} value={s.model?.key ?? ''} onChange={s.setModelKey}>
              {s.models.map((m) => (
                <option key={m.key} value={m.key}>
                  {m.displayName}
                  {m.badge === 'best-results' ? ` · ★ ${t('badgeBestResults')}` : ''} ·{' '}
                  {s.custom ? t('perImageEur', { eur: s.eurFor(m) === null ? '—' : eur(s.eurFor(m)!) }) : t('perImage', { count: s.costFor(m) })}
                </option>
              ))}
            </BarSelect>
            {s.allowsBatch ? (
              <BarSelect label={t('speed')} value={s.delivery} onChange={(v) => s.setDelivery(v === 'batch' ? 'batch' : 'direct')}>
                <option value="batch">{t('speedBatch')}</option>
                <option value="direct">{t('speedDirect')}</option>
              </BarSelect>
            ) : null}
            {fixedFormat ? null : (
              <BarSelect label={t('format')} value={s.aspectRatio} onChange={s.setAspectRatio}>
                {(s.model?.aspectRatios ?? []).map((ratio) => (
                  <option key={ratio} value={ratio}>
                    {ratio}
                  </option>
                ))}
              </BarSelect>
            )}
            {extraControl}
            <div className="ml-auto flex items-center gap-3">
              <span className="text-sm text-ink-muted tabular-nums">{s.custom ? t('customPlan') : t('available', { available })}</span>
              {step ? (
                <Button onClick={askToConfirm} disabled={step.pending}>
                  {step.pending ? <Loader2 aria-hidden className="size-4 animate-spin" /> : <Sparkles aria-hidden className="size-4" />}
                  {step.pending ? step.pendingLabel : step.label}
                </Button>
              ) : (
                <Button onClick={askToConfirm} disabled={pending || !s.model || imageCount === 0}>
                  {pending ? <Loader2 aria-hidden className="size-4 animate-spin" /> : <Sparkles aria-hidden className="size-4" />}
                  {pending ? t('starting') : (generateLabel ?? t('generate', { count: imageCount }))}
                </Button>
              )}
            </div>
          </>
        )}
      </div>
      <FormError message={problem ?? error} />
    </div>
  );
}

export function BarSelect(props: { label: string; value: string | number; onChange: (v: string) => void; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs font-semibold text-ink-muted">{props.label}</span>
      <select
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
        className="h-10 rounded-[var(--radius-control)] bg-surface px-2.5 text-sm font-medium ring-1 ring-line ring-inset focus:ring-2 focus:ring-cyc focus:outline-none"
      >
        {props.children}
      </select>
    </label>
  );
}
