'use client';

import { Minus, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import {
  CHAT_MESSAGES,
  LAYOUT_TEXTS,
  POST_LIMITS,
  parseChatLine,
  postSlideShapes,
  type PostPlan,
  type PostSlide,
  type PostSlideShape,
} from '@ellie/mod-prompt-engine/contracts';
import { cn } from '@ellie/ui';
import type { PostPlanDto } from '../contracts';
import { Area, FoldedArea, IconButton, Line } from './plan-fields';

/**
 * A written post, editable before any image is paid for: the hook, one card per slide with the
 * words Ellie will set on it (chats as bubbles), and the caption. The template's shape (slides,
 * roles, layouts) is fixed; only the words and scenes change.
 */
export function PostPlanEditor({ post, onChange, problems }: { post: PostPlanDto; onChange: (plan: PostPlan) => void; problems: string[] }) {
  const t = useTranslations('generation.post.plan');
  const { plan, choice } = post;
  const shapes = postSlideShapes(choice.templateId, choice.slideCount);
  const setSlide = (index: number, slide: PostSlide) => onChange({ ...plan, slides: plan.slides.map((s, i) => (i === index ? slide : s)) });

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-y-auto pr-1 pb-1">
      {problems.length ? (
        <ul role="alert" className="flex flex-col gap-1 rounded-[var(--radius-control)] bg-danger/10 p-3 text-sm text-danger">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      ) : null}
      <Line label={t('hook')} value={plan.hook} max={POST_LIMITS.hookChars} onChange={(hook) => onChange({ ...plan, hook })} />
      <div className={cn('grid items-start gap-4', shapes.length === 3 ? 'xl:grid-cols-3' : 'xl:grid-cols-2')}>
        {plan.slides.map((slide, i) => {
          const shape = shapes[i];
          if (!shape) return null;
          return (
            <SlideCard key={i} number={i + 1} title={t(`roles.${shape.role}`)} hint={t(`layouts.${shape.layout}`)}>
              {shape.layout === 'chat' ? (
                <ChatLines values={slide.tekst} limits={CHAT_MESSAGES[choice.variant ?? 'A']} onChange={(tekst) => setSlide(i, { ...slide, tekst })} />
              ) : (
                <Texts slide={slide} shape={shape} onChange={(next) => setSlide(i, next)} />
              )}
              {shape.cta !== 'none' ? (
                <Line
                  label={shape.cta === 'required' ? t('cta') : t('ctaOptional')}
                  value={slide.oproep ?? ''}
                  max={40}
                  onChange={(v) => setSlide(i, withCta(slide, v))}
                />
              ) : null}
              {shape.layout !== 'chat' ? (
                <FoldedArea title={t('scene')} label={t('sceneLabel')} value={slide.beeldprompt} max={700} onChange={(beeldprompt) => setSlide(i, { ...slide, beeldprompt })} />
              ) : null}
            </SlideCard>
          );
        })}
      </div>
      <Area label={t('caption')} hint={t('captionHint')} value={plan.caption} max={POST_LIMITS.captionChars} rows={3} onChange={(caption) => onChange({ ...plan, caption })} />
    </div>
  );
}

function withCta(slide: PostSlide, value: string): PostSlide {
  const { oproep: _, ...rest } = slide;
  return value ? { ...rest, oproep: value } : rest;
}

function SlideCard({ number, title, hint, children }: { number: number; title: string; hint: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-3 rounded-[var(--radius-panel)] bg-surface p-4 ring-1 ring-line">
      <header className="flex items-start gap-3">
        <span className="grid size-7 shrink-0 place-items-center rounded-full bg-ink text-sm font-semibold text-white">{number}</span>
        <div>
          <h3 className="font-display font-semibold">{title}</h3>
          <p className="text-xs text-ink-muted">{hint}</p>
        </div>
      </header>
      {children}
    </section>
  );
}

/** The words on an image slide; the layout decides how many. */
function Texts({ slide, shape, onChange }: { slide: PostSlide; shape: PostSlideShape; onChange: (slide: PostSlide) => void }) {
  const t = useTranslations('generation.post.plan');
  const limits = LAYOUT_TEXTS[shape.layout as Exclude<PostSlideShape['layout'], 'chat'>];
  const label = shape.layout === 'two-boards' ? (i: number) => t(i === 0 ? 'boardLeft' : 'boardRight') : (i: number) => t('text', { n: i + 1 });
  const set = (tekst: string[]) => onChange({ ...slide, tekst, ...(slide.iconen ? { iconen: slide.iconen.slice(0, tekst.length) } : {}) });
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1.5 text-xs font-semibold text-ink-muted">{t('texts')}</legend>
      {slide.tekst.map((value, i) => (
        <div key={i} className="flex items-start gap-2">
          <Line label={label(i)} hideLabel={shape.layout !== 'two-boards'} value={value} max={POST_LIMITS.textChars} onChange={(v) => set(slide.tekst.map((x, j) => (j === i ? v : x)))} />
          {limits.max > limits.min ? (
            <IconButton label={t('removeText')} disabled={slide.tekst.length <= limits.min} onClick={() => set(slide.tekst.filter((_, j) => j !== i))}>
              <Minus aria-hidden className="size-4" />
            </IconButton>
          ) : null}
        </div>
      ))}
      {slide.tekst.length < limits.max ? (
        <button type="button" onClick={() => set([...slide.tekst, ''])} className="flex items-center gap-1.5 self-start text-sm font-medium text-cyc hover:underline">
          <Plus aria-hidden className="size-4" />
          {t('addText')}
        </button>
      ) : null}
    </fieldset>
  );
}

/** A line being typed ("B: " with no text yet) keeps its sender. */
function emptyMessage(line: string): { from: 'a' | 'b'; text: string; attachment: boolean } {
  const prefix = /^\s*([AaBb])\s*[:：]\s*(.*)$/s.exec(line);
  return prefix ? { from: prefix[1]!.toLowerCase() as 'a' | 'b', text: prefix[2]!, attachment: false } : { from: 'a', text: line, attachment: false };
}

/** Chat messages as bubbles between two people, A and B. */
function ChatLines({ values, limits, onChange }: { values: string[]; limits: { min: number; max: number }; onChange: (v: string[]) => void }) {
  const t = useTranslations('generation.post.plan');
  const messages = values.map((line) => parseChatLine(line) ?? emptyMessage(line));
  const write = (next: typeof messages) =>
    onChange(next.map((m) => `${m.from.toUpperCase()}: ${m.attachment ? '[bijlage] ' : ''}${m.text}`));
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1.5 text-xs font-semibold text-ink-muted">{t('chat')}</legend>
      {messages.map((m, i) => (
        <div key={i} className={cn('flex items-start gap-2', m.from === 'b' && 'flex-row-reverse')}>
          <button
            type="button"
            title={t('switchSender')}
            onClick={() => write(messages.map((x, j) => (j === i ? { ...x, from: x.from === 'a' ? 'b' : 'a' } : x)))}
            className={cn('grid size-10 shrink-0 place-items-center rounded-full text-xs font-semibold', m.from === 'a' ? 'bg-backdrop' : 'bg-cyc/20')}
          >
            {m.from === 'a' ? t('personA') : t('personB')}
          </button>
          <Line label={t('message', { n: i + 1 })} hideLabel value={m.text} max={POST_LIMITS.textChars} onChange={(text) => write(messages.map((x, j) => (j === i ? { ...x, text } : x)))} />
          <IconButton label={t('removeMessage')} disabled={messages.length <= limits.min} onClick={() => write(messages.filter((_, j) => j !== i))}>
            <Minus aria-hidden className="size-4" />
          </IconButton>
        </div>
      ))}
      {messages.length < limits.max ? (
        <button
          type="button"
          onClick={() => write([...messages, { from: messages.at(-1)?.from === 'a' ? 'b' : 'a', text: '', attachment: false }])}
          className="flex items-center gap-1.5 self-start text-sm font-medium text-cyc hover:underline"
        >
          <Plus aria-hidden className="size-4" />
          {t('addMessage')}
        </button>
      ) : null}
    </fieldset>
  );
}
