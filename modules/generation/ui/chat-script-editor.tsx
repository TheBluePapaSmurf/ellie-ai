'use client';

import { ArrowLeftRight, ChevronLeft, ImageIcon, Phone, Plus, Video, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { CHAT_LIMITS, CHAT_UI_WORDS, type ChatMessage, type ChatScript, type OfferText } from '@ellie/mod-prompt-engine/contracts';
import { cn } from '@ellie/ui';
import { FoldedArea } from './plan-fields';

type Errors = Record<string, string>;
type Part = 'before' | 'after';

/**
 * The AI's chat, editable before any image is paid for, shown the way it will look: the friend's
 * messages left in white, "my" messages right in green, the product card in between. Every bubble
 * is a text field; senders can be swapped and messages added or removed within the limits.
 */
export function ChatScriptEditor({
  script,
  onChange,
  errors,
  cardPrice,
}: {
  script: ChatScript;
  onChange: (next: ChatScript) => void;
  /** Field errors keyed by path ("before.1.text", "card.title"). */
  errors: Errors;
  /** The offer's texts as the card will show them (null = no price on the card). */
  cardPrice: OfferText | null;
}) {
  const t = useTranslations('generation.chat.editor');
  const setPart = (part: Part, messages: ChatMessage[]) => onChange({ ...script, [part]: messages });
  const card = script.card;

  const messages = (part: Part) => (
    <>
      {script[part].map((message, i) => (
        <Bubble
          key={`${part}-${i}`}
          message={message}
          name={script.contactName}
          error={errors[`${part}.${i}.text`]}
          canRemove={script[part].length > CHAT_LIMITS[part].min}
          onChange={(next) => setPart(part, script[part].map((m, j) => (j === i ? next : m)))}
          onRemove={() => setPart(part, script[part].filter((_, j) => j !== i))}
        />
      ))}
      {script[part].length < CHAT_LIMITS[part].max ? (
        <div className="flex justify-between gap-2 py-1">
          <AddButton label={t('addFriend', { name: script.contactName || t('friend') })} onClick={() => setPart(part, [...script[part], { from: 'friend', text: '' }])} />
          <AddButton label={t('addMine')} onClick={() => setPart(part, [...script[part], { from: 'me', text: '' }])} />
        </div>
      ) : null}
      {errors[part] ? <p className="text-center text-xs text-danger">{errors[part]}</p> : null}
    </>
  );

  return (
    <div className="flex h-full min-h-0 items-start justify-center overflow-y-auto pb-1">
      <div className="flex w-full max-w-md flex-col overflow-hidden rounded-[var(--radius-panel)] ring-1 ring-line">
        <header className="flex items-center gap-3 bg-surface px-3 py-2.5">
          <ChevronLeft aria-hidden className="size-5 text-[#1c8adb]" />
          <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-[#f0763f] font-semibold text-white">
            {script.contactName.trim().charAt(0).toUpperCase() || '?'}
          </span>
          <label className="flex min-w-0 flex-1 flex-col">
            <span className="sr-only">{t('contactName')}</span>
            <input
              value={script.contactName}
              maxLength={20}
              onChange={(e) => onChange({ ...script, contactName: e.target.value })}
              aria-invalid={Boolean(errors.contactName)}
              className={cn('rounded px-1 font-semibold hover:ring-1 hover:ring-line focus:ring-2 focus:ring-cyc focus:outline-none', errors.contactName && 'ring-1 ring-danger')}
            />
            <span className="px-1 text-xs text-ink-muted">{CHAT_UI_WORDS[script.language].online}</span>
          </label>
          <Video aria-hidden className="size-5 text-[#1c8adb]" />
          <Phone aria-hidden className="size-5 text-[#1c8adb]" />
        </header>

        <div className="flex flex-col gap-1.5 bg-[#efe7dd] px-3 py-3">
          <span className="mx-auto mb-1 rounded-md bg-white/90 px-2 py-0.5 text-xs text-ink-muted shadow-sm">{CHAT_UI_WORDS[script.language].today}</span>
          {messages('before')}

          <div className="ml-auto flex w-[82%] flex-col gap-2 rounded-xl rounded-tr-sm bg-[#d9fdd3] p-1.5 shadow-sm">
            <div className="grid aspect-[16/9] place-items-center rounded-lg bg-black/10 text-center text-xs text-ink-muted">
              <span className="flex flex-col items-center gap-1 px-4">
                <ImageIcon aria-hidden className="size-5" />
                {t('cardPhoto')}
              </span>
            </div>
            <div className="flex flex-col gap-1 px-1.5 pb-1">
              <CardInput label={t('cardTitle')} value={card.title} max={30} bold error={errors['card.title']} onChange={(v) => onChange({ ...script, card: { ...card, title: v } })} />
              <CardInput label={t('cardSubtitle')} value={card.subtitle} max={50} error={errors['card.subtitle']} onChange={(v) => onChange({ ...script, card: { ...card, subtitle: v } })} />
              {cardPrice?.price || cardPrice?.deal || cardPrice?.bundle || cardPrice?.shipping ? (
                <div className="flex flex-wrap items-center gap-2 px-1 pt-1">
                  {cardPrice.wasPrice ? <span className="text-sm text-ink-muted line-through">{cardPrice.wasPrice}</span> : null}
                  {cardPrice.price ? <span className="rounded-full bg-[#f26b1d] px-3 py-0.5 text-lg font-bold text-white">{cardPrice.price}</span> : null}
                  {[cardPrice.deal, cardPrice.bundle, cardPrice.shipping].filter(Boolean).map((label) => (
                    <span key={label} className="rounded bg-[#f26b1d] px-1.5 py-0.5 text-xs font-semibold text-white">
                      {label}
                    </span>
                  ))}
                </div>
              ) : (
                <span className="px-1 text-xs text-ink-muted">{t('noPrice')}</span>
              )}
            </div>
          </div>

          {messages('after')}
        </div>

        <div className="bg-surface px-3 pb-3">
          <FoldedArea title={t('scene')} label={t('sceneLabel')} value={card.scene} max={500} error={errors['card.scene']} onChange={(v) => onChange({ ...script, card: { ...card, scene: v } })} />
        </div>
      </div>
    </div>
  );
}

function Bubble({ message, name, error, canRemove, onChange, onRemove }: { message: ChatMessage; name: string; error?: string; canRemove: boolean; onChange: (m: ChatMessage) => void; onRemove: () => void }) {
  const t = useTranslations('generation.chat.editor');
  const mine = message.from === 'me';
  const sender = mine ? t('me') : name || t('friend');
  return (
    <div className={cn('group flex items-start gap-1', mine ? 'flex-row-reverse' : 'flex-row')}>
      <label className={cn('flex max-w-[78%] min-w-[45%] flex-col rounded-xl px-2.5 py-1.5 shadow-sm', mine ? 'rounded-tr-sm bg-[#d9fdd3]' : 'rounded-tl-sm bg-white', error && 'ring-2 ring-danger')}>
        <span className="sr-only">{t('messageFrom', { name: sender })}</span>
        <textarea
          value={message.text}
          maxLength={110}
          rows={1}
          onChange={(e) => onChange({ ...message, text: e.target.value })}
          aria-invalid={Boolean(error)}
          className="[field-sizing:content] min-h-5 resize-none bg-transparent text-sm text-[#111b21] focus:outline-none"
        />
        {error ? <span className="text-xs text-danger">{error}</span> : null}
      </label>
      <div className="flex flex-col gap-0.5 opacity-60 group-focus-within:opacity-100 group-hover:opacity-100">
        <SmallButton label={t('swap')} onClick={() => onChange({ ...message, from: mine ? 'friend' : 'me' })}>
          <ArrowLeftRight aria-hidden className="size-3.5" />
        </SmallButton>
        <SmallButton label={t('remove')} disabled={!canRemove} onClick={onRemove}>
          <X aria-hidden className="size-3.5" />
        </SmallButton>
      </div>
    </div>
  );
}

function CardInput({ label, value, max, bold, error, onChange }: { label: string; value: string; max: number; bold?: boolean; error?: string; onChange: (v: string) => void }) {
  return (
    <label className="flex flex-col">
      <span className="sr-only">{label}</span>
      <input
        value={value}
        maxLength={max}
        placeholder={label}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={Boolean(error)}
        className={cn('rounded bg-transparent px-1 text-sm text-[#111b21] hover:ring-1 hover:ring-black/15 focus:ring-2 focus:ring-cyc focus:outline-none', bold && 'font-bold', error && 'ring-1 ring-danger')}
      />
      {error ? <span className="px-1 text-xs text-danger">{error}</span> : null}
    </label>
  );
}

function SmallButton({ label, disabled, onClick, children }: { label: string; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} disabled={disabled} onClick={onClick} className="grid size-6 place-items-center rounded-full bg-white/80 text-ink-muted shadow-sm hover:text-ink disabled:opacity-40">
      {children}
    </button>
  );
}

function AddButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex items-center gap-1 rounded-full bg-white/80 px-2.5 py-1 text-xs font-medium text-ink-muted shadow-sm hover:text-ink">
      <Plus aria-hidden className="size-3.5" />
      {label}
    </button>
  );
}
