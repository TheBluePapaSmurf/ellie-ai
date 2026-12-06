'use client';

import { ChevronDown, Minus, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { BenefitIcon, CART_CTA, type CarouselPlan } from '@ellie/mod-prompt-engine/contracts';
import { cn } from '@ellie/ui';

type Errors = Record<string, string>;

/**
 * The AI's carousel plan, editable before any image is paid for: one card per slide with the
 * on-image copy up front and the scene description folded away.
 */
export function CarouselPlanEditor({
  plan,
  onChange,
  errors,
  showPersona,
}: {
  plan: CarouselPlan;
  onChange: (next: CarouselPlan) => void;
  /** Field errors keyed by path ("problem.headline", "conversion.benefits.1.label"). */
  errors: Errors;
  /** Hidden when a saved avatar decides who is in the slides. */
  showPersona: boolean;
}) {
  const t = useTranslations('generation.carousel.plan');
  const set = <K extends keyof CarouselPlan>(key: K, value: CarouselPlan[K]) => onChange({ ...plan, [key]: value });
  const { problem, solution, conversion } = plan;

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-y-auto pr-1 pb-1">
      {showPersona ? (
        <Area label={t('persona')} hint={t('personaHint')} value={plan.persona} max={300} rows={2} error={errors.persona} onChange={(v) => set('persona', v)} />
      ) : null}
      <div className="grid items-start gap-4 xl:grid-cols-3">
        <SlideCard number={1} title={t('problem')} hint={t('problemHint')}>
          <Line label={t('headline')} value={problem.headline} max={40} error={errors['problem.headline']} onChange={(v) => set('problem', { ...problem, headline: v })} />
          <Lines label={t('captions')} values={problem.captions} max={70} min={1} limit={2} errors={errors} path="problem.captions" onChange={(v) => set('problem', { ...problem, captions: v })} />
          <Scene value={problem.scene} error={errors['problem.scene']} onChange={(v) => set('problem', { ...problem, scene: v })} />
        </SlideCard>

        <SlideCard number={2} title={t('solution')} hint={t('solutionHint')}>
          <Line label={t('headline')} value={solution.headline} max={40} error={errors['solution.headline']} onChange={(v) => set('solution', { ...solution, headline: v })} />
          <Lines label={t('lines')} values={solution.lines} max={80} min={1} limit={2} errors={errors} path="solution.lines" onChange={(v) => set('solution', { ...solution, lines: v })} />
          <Area label={t('detail')} hint={t('detailHint')} value={solution.detail} max={200} rows={2} error={errors['solution.detail']} onChange={(v) => set('solution', { ...solution, detail: v })} />
          <Scene value={solution.scene} error={errors['solution.scene']} onChange={(v) => set('solution', { ...solution, scene: v })} />
        </SlideCard>

        <SlideCard number={3} title={t('conversion')} hint={t('conversionHint')}>
          <Line label={t('title')} value={conversion.title} max={30} error={errors['conversion.title']} onChange={(v) => set('conversion', { ...conversion, title: v })} />
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1.5 text-xs font-semibold text-ink-muted">{t('benefits')}</legend>
            {conversion.benefits.map((benefit, i) => (
              <div key={i} className="flex items-start gap-2">
                <select
                  aria-label={t('icon', { n: i + 1 })}
                  value={benefit.icon}
                  onChange={(e) => set('conversion', { ...conversion, benefits: conversion.benefits.map((b, j) => (j === i ? { ...b, icon: e.target.value as BenefitIcon } : b)) })}
                  className="h-10 w-28 shrink-0 rounded-[var(--radius-control)] bg-surface px-2 text-sm ring-1 ring-line ring-inset"
                >
                  {BenefitIcon.options.map((icon) => (
                    <option key={icon} value={icon}>
                      {t(`icons.${icon}`)}
                    </option>
                  ))}
                </select>
                <Line
                  label={t('benefit', { n: i + 1 })}
                  hideLabel
                  value={benefit.label}
                  max={30}
                  error={errors[`conversion.benefits.${i}.label`]}
                  onChange={(v) => set('conversion', { ...conversion, benefits: conversion.benefits.map((b, j) => (j === i ? { ...b, label: v } : b)) })}
                />
                <IconButton
                  label={t('removeBenefit')}
                  disabled={conversion.benefits.length <= 3}
                  onClick={() => set('conversion', { ...conversion, benefits: conversion.benefits.filter((_, j) => j !== i) })}
                >
                  <Minus aria-hidden className="size-4" />
                </IconButton>
              </div>
            ))}
            {conversion.benefits.length < 5 ? (
              <button
                type="button"
                onClick={() => set('conversion', { ...conversion, benefits: [...conversion.benefits, { label: '', icon: 'check' }] })}
                className="flex items-center gap-1.5 self-start text-sm font-medium text-cyc hover:underline"
              >
                <Plus aria-hidden className="size-4" />
                {t('addBenefit')}
              </button>
            ) : null}
          </fieldset>
          <Line label={t('claim')} value={conversion.claim} max={36} error={errors['conversion.claim']} onChange={(v) => set('conversion', { ...conversion, claim: v })} />
          <div className="flex flex-col gap-1">
            <span className="text-sm font-medium">{t('cta')}</span>
            <span className="rounded-[var(--radius-control)] bg-backdrop px-3 py-2 text-sm">{CART_CTA[plan.language]}</span>
            <span className="text-xs text-ink-muted">{t('ctaFixed')}</span>
          </div>
          <Scene value={conversion.scene} error={errors['conversion.scene']} onChange={(v) => set('conversion', { ...conversion, scene: v })} />
        </SlideCard>
      </div>
    </div>
  );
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

function Line({ label, value, max, error, onChange, hideLabel }: { label: string; value: string; max: number; error?: string; onChange: (v: string) => void; hideLabel?: boolean }) {
  return (
    <label className={cn('flex min-w-0 flex-col gap-1', hideLabel && 'flex-1')}>
      <span className={cn('text-xs font-semibold text-ink-muted', hideLabel && 'sr-only')}>{label}</span>
      <input
        value={value}
        maxLength={max}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={Boolean(error)}
        className={cn('h-10 rounded-[var(--radius-control)] bg-surface px-3 text-sm ring-1 ring-line ring-inset focus:ring-2 focus:ring-cyc focus:outline-none', error && 'ring-danger')}
      />
      {error ? <span className="text-xs text-danger">{error}</span> : null}
    </label>
  );
}

function Lines(props: { label: string; values: string[]; max: number; min: number; limit: number; errors: Errors; path: string; onChange: (v: string[]) => void }) {
  const t = useTranslations('generation.carousel.plan');
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1.5 text-xs font-semibold text-ink-muted">{props.label}</legend>
      {props.values.map((value, i) => (
        <div key={i} className="flex items-start gap-2">
          <Line label={`${props.label} ${i + 1}`} hideLabel value={value} max={props.max} error={props.errors[`${props.path}.${i}`]} onChange={(v) => props.onChange(props.values.map((x, j) => (j === i ? v : x)))} />
          <IconButton label={t('removeLine')} disabled={props.values.length <= props.min} onClick={() => props.onChange(props.values.filter((_, j) => j !== i))}>
            <Minus aria-hidden className="size-4" />
          </IconButton>
        </div>
      ))}
      {props.values.length < props.limit ? (
        <button type="button" onClick={() => props.onChange([...props.values, ''])} className="flex items-center gap-1.5 self-start text-sm font-medium text-cyc hover:underline">
          <Plus aria-hidden className="size-4" />
          {t('addLine')}
        </button>
      ) : null}
    </fieldset>
  );
}

function Area({ label, hint, value, max, rows, error, onChange }: { label: string; hint?: string; value: string; max: number; rows: number; error?: string; onChange: (v: string) => void }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs font-semibold text-ink-muted">{label}</span>
      <textarea
        value={value}
        maxLength={max}
        rows={rows}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={Boolean(error)}
        className={cn('resize-y rounded-[var(--radius-control)] bg-surface px-3 py-2 text-sm ring-1 ring-line ring-inset focus:ring-2 focus:ring-cyc focus:outline-none', error && 'ring-danger')}
      />
      {error ? <span className="text-xs text-danger">{error}</span> : hint ? <span className="text-xs text-ink-muted">{hint}</span> : null}
    </label>
  );
}

/** The scene is for the image model; folded away so the copy stays in focus. */
function Scene({ value, error, onChange }: { value: string; error?: string; onChange: (v: string) => void }) {
  const t = useTranslations('generation.carousel.plan');
  const [open, setOpen] = useState(Boolean(error));
  return (
    <div className="flex flex-col gap-2 border-t border-line pt-3">
      <button type="button" aria-expanded={open || Boolean(error)} onClick={() => setOpen((o) => !o)} className="flex items-center justify-between text-left text-xs font-semibold text-ink-muted hover:text-ink">
        {t('scene')}
        <ChevronDown aria-hidden className={cn('size-4 transition-transform', (open || error) && 'rotate-180')} />
      </button>
      {open || error ? <Area label={t('sceneLabel')} value={value} max={500} rows={4} error={error} onChange={onChange} /> : null}
    </div>
  );
}

function IconButton({ label, disabled, onClick, children }: { label: string; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="grid size-10 shrink-0 place-items-center rounded-[var(--radius-control)] text-ink-muted ring-1 ring-line hover:text-ink disabled:opacity-40"
    >
      {children}
    </button>
  );
}
