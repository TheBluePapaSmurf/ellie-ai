'use client';

import { useQuery } from '@tanstack/react-query';
import { ArrowDown, ArrowLeft, ArrowUp, Check as CheckIcon, ChevronDown, GalleryHorizontalEnd, Image as ImageIcon, Plus, Trash2, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { AspectRatio } from '@ellie/mod-models/contracts';
import { PROMPT_LIBRARY_API, SCENE_CATEGORIES, type PromptLibraryDto, type SceneCategory } from '@ellie/mod-prompt-library/contracts';
import { ApiError, Button, FormError, MultiPickerField, SegmentedControl, TextField, apiFetch, cn } from '@ellie/ui';
import {
  CUSTOM_PLACEHOLDERS,
  COMMERCIAL_EVENTS,
  CUSTOM_TEMPLATE_LIMITS,
  EVENT_LEAD_DAYS,
  addDays,
  commercialEvent,
  eventWindow,
  formatEventDay,
  localToday,
  postDay,
  isCommercialEventKey,
  nextOccurrence,
  type CommercialEventKey,
  DEFAULT_TEMPLATE_COPY,
  SaveCustomTemplateInput,
  splitHashtags,
  type CustomPlaceholder,
  type CustomTemplateDto,
  type CustomTemplateFormat,
  type SceneLink,
} from '../contracts';
import { useCustomTemplate, useDeleteCustomTemplate, useSaveCustomTemplate } from './use-custom-templates';

type Draft = SaveCustomTemplateInput;

/**
 * A new template starts as free as possible: nothing linked, no standard negatives, no safe
 * zones. Whatever the user doesn't turn on, Ellie leaves to their prompt.
 */
const EMPTY: Draft = {
  name: '',
  description: '',
  format: 'image',
  positivePrompt: '',
  slides: [],
  copy: DEFAULT_TEMPLATE_COPY,
  negativePrompt: '',
  scene: {},
  productIds: [],
  events: [],
  eventLeadDays: null,
  aspectRatio: '3:4',
  standardNegatives: false,
  safeArea: false,
};

function toDraft(template: CustomTemplateDto): Draft {
  const { id: _id, templateId: _templateId, revision: _revision, createdAt: _createdAt, updatedAt: _updatedAt, ...draft } = template;
  return draft;
}

const usesPlaceholder = (prompt: string, key: CustomPlaceholder) => new RegExp(`\\{\\s*${key}\\s*\\}`, 'i').test(prompt);

/** What the page plugs in next to the form for a saved template. */
export interface TemplateTestSlot {
  templateId: string;
  format: CustomTemplateFormat;
  slides: number;
  aspectRatio: string;
  /** Saves unsaved changes first; false when the form doesn't validate. */
  prepare: () => Promise<boolean>;
  dirty: boolean;
}

export interface TemplateEditorProps {
  /** Absent = a new template. */
  templateId?: string;
  /** Product multi-select from the products module, composed in by the page. */
  renderProductSelect: (label: string, value: string[], onChange: (productIds: string[]) => void, max: number) => ReactNode;
  /** "Test this template" (generation module), composed in by the page. */
  renderTest?: (slot: TemplateTestSlot) => ReactNode;
}

/** Make or edit one of your own templates: the prompt, what it may be combined with, and a test run. */
export function TemplateEditor({ templateId, renderProductSelect, renderTest }: TemplateEditorProps) {
  const t = useTranslations('templates.editor');
  const existing = useCustomTemplate(templateId);

  if (templateId && existing.isPending) return <p className="text-ink-muted">{t('loading')}</p>;
  if (templateId && !existing.data) {
    return (
      <div className="flex flex-col items-start gap-4">
        <p role="alert" className="text-danger">
          {t('notFound')}
        </p>
        <BackLink />
      </div>
    );
  }
  // Keyed, so a reloaded template starts a fresh form.
  return <EditorForm key={existing.data?.id ?? 'new'} template={existing.data} renderProductSelect={renderProductSelect} renderTest={renderTest} />;
}

function BackLink() {
  const t = useTranslations('templates.editor');
  return (
    <Link href="/templates" className="inline-flex items-center gap-1.5 text-sm font-medium text-ink-muted hover:text-ink">
      <ArrowLeft aria-hidden className="size-4" />
      {t('back')}
    </Link>
  );
}

function EditorForm({ template, renderProductSelect, renderTest }: { template?: CustomTemplateDto } & Omit<TemplateEditorProps, 'templateId'>) {
  const t = useTranslations('templates.editor');
  const router = useRouter();
  const save = useSaveCustomTemplate();
  const remove = useDeleteCustomTemplate();
  const initial = useMemo(() => (template ? toDraft(template) : EMPTY), [template]);
  const [draft, setDraft] = useState<Draft>(initial);
  const [savedDraft, setSavedDraft] = useState<Draft>(initial);
  const [error, setError] = useState<string | null>(null);
  const [justSaved, setJustSaved] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const set = (patch: Partial<Draft>) => {
    setJustSaved(false);
    setDraft((prev) => ({ ...prev, ...patch }));
  };
  const dirty = JSON.stringify(draft) !== JSON.stringify(savedDraft);

  /** Saves; a new template then opens on its own page (where it can be tested). */
  async function persist(): Promise<CustomTemplateDto | null> {
    setError(null);
    const parsed = SaveCustomTemplateInput.safeParse(draft);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? t('errors.generic'));
      return null;
    }
    try {
      const result = await save.mutateAsync({ id: template?.id, input: parsed.data });
      setSavedDraft(draft);
      setJustSaved(true);
      if (!template) router.push(`/templates/${result.id}`);
      return result;
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('errors.generic'));
      return null;
    }
  }

  async function destroy() {
    if (!template) return;
    try {
      await remove.mutateAsync(template.id);
      router.push('/templates');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('errors.generic'));
    }
  }

  const setFormat = (format: CustomTemplateFormat) => {
    if (format === draft.format) return;
    set(
      format === 'carousel'
        ? { format, slides: draft.slides.length ? draft.slides : [{ prompt: '' }, { prompt: '' }, { prompt: '' }] }
        : { format, slides: [] },
    );
  };

  const linkedCount = Object.keys(draft.scene).length;
  return (
    <form
      className="flex flex-col gap-8"
      onSubmit={(e) => {
        e.preventDefault();
        void persist();
      }}
    >
      <header className="flex flex-col gap-4">
        <BackLink />
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h1 className="min-w-0 truncate font-display text-[clamp(1.75rem,3.5vw,2.5rem)] leading-[1.05] font-semibold tracking-[-0.025em]">
            {template ? draft.name || template.name : t('newTitle')}
          </h1>
          <div className="flex items-center gap-3">
            <span role="status" className="text-sm text-ink-muted">
              {justSaved && !dirty ? (
                <span className="inline-flex items-center gap-1">
                  <CheckIcon aria-hidden className="size-4 text-cyc" />
                  {t('saved')}
                </span>
              ) : template && dirty ? (
                t('unsaved')
              ) : null}
            </span>
            <Button type="submit" disabled={save.isPending || (Boolean(template) && !dirty)}>
              {save.isPending ? t('saving') : t('save')}
            </Button>
          </div>
        </div>
        <FormError message={error} />
      </header>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(20rem,26rem)]">
        <div className="flex flex-col gap-6">
          <Section number={1} title={t('steps.basics')}>
            <TextField label={t('name')} placeholder={t('namePlaceholder')} maxLength={CUSTOM_TEMPLATE_LIMITS.name} value={draft.name} onChange={(e) => set({ name: e.target.value })} required />
            <SegmentedControl
              label={t('steps.basics')}
              variant="cards"
              value={draft.format}
              onChange={setFormat}
              options={[
                { value: 'image', label: t('formats.image'), hint: t('formats.imageHint'), icon: <ImageIcon aria-hidden className="size-5" /> },
                { value: 'carousel', label: t('formats.carousel'), hint: t('formats.carouselHint'), icon: <GalleryHorizontalEnd aria-hidden className="size-5" /> },
              ]}
            />
          </Section>

          <Section number={2} title={t('steps.prompt')} hint={t('steps.promptHint')}>
            {draft.format === 'image' ? (
              <PromptField
                label={t('positive')}
                placeholder={t('positivePlaceholder', { product: '{product}' })}
                value={draft.positivePrompt}
                onChange={(positivePrompt) => set({ positivePrompt })}
                max={CUSTOM_TEMPLATE_LIMITS.positivePrompt}
                className="min-h-72"
                productHint
              />
            ) : (
              <>
                <PromptField
                  label={t('shared')}
                  placeholder={t('sharedPlaceholder')}
                  value={draft.positivePrompt}
                  onChange={(positivePrompt) => set({ positivePrompt })}
                  max={CUSTOM_TEMPLATE_LIMITS.positivePrompt}
                  className="min-h-28"
                  hint={t('sharedHint')}
                />
                <SlidesField slides={draft.slides} onChange={(slides) => set({ slides })} />
              </>
            )}
            <PromptArea
              label={t('negative')}
              placeholder={t('negativePlaceholder')}
              hint={t('negativeHint')}
              max={CUSTOM_TEMPLATE_LIMITS.negativePrompt}
              value={draft.negativePrompt}
              onChange={(negativePrompt) => set({ negativePrompt })}
              className="min-h-20"
            />
          </Section>

          <Section number={3} title={t('steps.products')} hint={t('productsHint')}>
            {renderProductSelect(t('chooseProducts'), draft.productIds, (productIds) => set({ productIds }), CUSTOM_TEMPLATE_LIMITS.products)}
          </Section>

          <Section number={4} title={t('steps.events')} hint={t('steps.eventsHint')}>
            <EventsField events={draft.events} leadDays={draft.eventLeadDays} onChange={(change) => set(change)} />
          </Section>

          <Section number={5} title={t('steps.copy')} hint={t('steps.copyHint')}>
            <CopyFields value={draft.copy} onChange={(copy) => set({ copy })} />
          </Section>

          <Fold title={t('steps.links')} summary={t('steps.linksCount', { count: linkedCount })} hint={t('steps.linksHint')} open={linkedCount > 0}>
            <SceneLinksFields draft={draft} onChange={(scene) => set({ scene })} />
          </Fold>

          <Fold title={t('steps.more')}>
            <TextField
              label={t('description')}
              maxLength={CUSTOM_TEMPLATE_LIMITS.description}
              value={draft.description}
              onChange={(e) => set({ description: e.target.value })}
            />
            <p className="-mt-3 text-sm text-ink-muted">{t('descriptionHint')}</p>
            <label className="flex flex-col gap-1.5 text-sm font-medium">
              {t('aspectRatio')}
              <select value={draft.aspectRatio} onChange={(e) => set({ aspectRatio: e.target.value })} className={SELECT_CLASS}>
                {AspectRatio.options.map((ratio) => (
                  <option key={ratio} value={ratio}>
                    {ratio}
                  </option>
                ))}
              </select>
            </label>
            <Toggle label={t('safeArea')} hint={t('safeAreaHint')} checked={draft.safeArea} onChange={(safeArea) => set({ safeArea })} />
            <Toggle label={t('standardNegatives')} hint={t('standardNegativesHint')} checked={draft.standardNegatives} onChange={(standardNegatives) => set({ standardNegatives })} />
          </Fold>
        </div>

        <aside className="flex flex-col gap-4 lg:sticky lg:top-24">
          {template && renderTest ? (
            renderTest({
              templateId: template.templateId,
              format: savedDraft.format,
              slides: savedDraft.format === 'carousel' ? savedDraft.slides.length : 1,
              aspectRatio: savedDraft.aspectRatio,
              dirty,
              prepare: async () => (dirty ? Boolean(await persist()) : true),
            })
          ) : (
            <p className="rounded-[var(--radius-panel)] border border-dashed border-ink-muted/40 p-5 text-sm text-ink-muted">{t('testAfterSave')}</p>
          )}
          {template && dirty && renderTest ? <p className="text-sm text-ink-muted">{t('testSavesFirst')}</p> : null}
        </aside>
      </div>

      <footer className="flex flex-wrap items-center justify-between gap-4 border-t border-line pt-6">
        {template ? (
          confirmDelete ? (
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <span className="font-medium">{t('deleteConfirm')}</span>
              <span className="text-ink-muted">{t('deleteHint')}</span>
              <Button type="button" variant="secondary" size="sm" disabled={remove.isPending} onClick={() => void destroy()} className="text-danger">
                {t('deleteYes')}
              </Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => setConfirmDelete(false)}>
                {t('deleteNo')}
              </Button>
            </div>
          ) : (
            <Button type="button" variant="ghost" size="sm" onClick={() => setConfirmDelete(true)} className="text-danger hover:text-danger">
              {t('delete')}
            </Button>
          )
        ) : (
          <span />
        )}
        <Button type="submit" disabled={save.isPending || (Boolean(template) && !dirty)}>
          {save.isPending ? t('saving') : t('save')}
        </Button>
      </footer>
    </form>
  );
}

const SELECT_CLASS =
  'h-11 rounded-[var(--radius-control)] bg-surface px-3 text-[0.9375rem] font-normal ring-1 ring-line ring-inset focus:ring-2 focus:ring-cyc focus:outline-none';

/** Section 4: the occasions a template is for (Daily Drops uses it only in the days before one). */
function EventsField({
  events,
  leadDays,
  onChange,
}: {
  events: readonly string[];
  leadDays: number | null;
  onChange: (change: { events?: CommercialEventKey[]; eventLeadDays?: number | null }) => void;
}) {
  const t = useTranslations('templates.editor');
  const day = postDay();
  const today = localToday();
  const window = eventWindow(events, leadDays, day);
  const event = window ? commercialEvent(window.key) : undefined;
  const leadOf = (key: string) => commercialEvent(key)?.leadDays ?? 0;
  return (
    <div className="flex flex-col gap-4">
      <MultiPickerField
        label={t('events')}
        dialogTitle={t('eventsDialog')}
        placeholder={t('noEvents')}
        closeLabel={t('close')}
        doneLabel={t('done')}
        values={events}
        max={CUSTOM_TEMPLATE_LIMITS.events}
        onChange={(keys) => onChange({ events: keys.filter(isCommercialEventKey) })}
        options={COMMERCIAL_EVENTS.map((e) => {
          const date = nextOccurrence(e, day);
          return {
            value: e.key,
            title: `${e.emoji} ${e.name}`,
            description: date
              ? t('eventOption', { date: formatEventDay(date, today), from: formatEventDay(addDays(date, -(leadDays ?? e.leadDays)), today) })
              : t('eventNoDate'),
          };
        })}
      />
      {events.length > 0 && (
        <>
          <TextField
            label={t('leadDays')}
            type="number"
            inputMode="numeric"
            min={EVENT_LEAD_DAYS.min}
            max={EVENT_LEAD_DAYS.max}
            placeholder={t('leadDaysPlaceholder')}
            hint={t('leadDaysHint', { christmas: leadOf('christmas'), valentine: leadOf('valentines-day'), blackFriday: leadOf('black-friday'), min: EVENT_LEAD_DAYS.min, max: EVENT_LEAD_DAYS.max })}
            value={leadDays ?? ''}
            onChange={(e) => onChange({ eventLeadDays: e.target.value === '' ? null : Math.round(Number(e.target.value)) })}
          />
          {window && event && (
            <p className={cn('rounded-lg px-3 py-2 text-sm', window.active ? 'bg-cyc-soft text-cyc-strong' : 'bg-backdrop text-ink-muted')}>
              {t(window.active ? 'eventActive' : 'eventResting', {
                event: `${event.emoji} ${event.name}`,
                date: formatEventDay(window.date, today),
                from: formatEventDay(window.from, today),
              })}
            </p>
          )}
        </>
      )}
    </div>
  );
}

function Section({ number, title, hint, children }: { number: number; title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-5 rounded-[var(--radius-panel)] bg-surface p-5 ring-1 ring-line sm:p-6">
      <div className="flex items-start gap-3">
        <span aria-hidden className="grid size-7 shrink-0 place-items-center rounded-full bg-cyc-soft text-sm font-semibold text-cyc">
          {number}
        </span>
        <div className="flex flex-col gap-1">
          <h2 className="font-display text-lg leading-7 font-semibold">{title}</h2>
          {hint ? <p className="text-sm text-ink-muted">{hint}</p> : null}
        </div>
      </div>
      {children}
    </section>
  );
}

/** A section that stays closed until needed (fewer things to read at once). */
function Fold({ title, summary, hint, open, children }: { title: string; summary?: string; hint?: string; open?: boolean; children: ReactNode }) {
  return (
    <details open={open} className="group rounded-[var(--radius-panel)] bg-surface ring-1 ring-line">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-5 sm:px-6 [&::-webkit-details-marker]:hidden">
        <span className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="font-display text-lg font-semibold">{title}</span>
          {summary ? <span className="text-sm text-ink-muted">{summary}</span> : null}
        </span>
        <ChevronDown aria-hidden className="size-5 shrink-0 text-ink-muted transition-transform group-open:rotate-180" />
      </summary>
      <div className="flex flex-col gap-5 px-5 pb-5 sm:px-6 sm:pb-6">
        {hint ? <p className="text-sm text-ink-muted">{hint}</p> : null}
        {children}
      </div>
    </details>
  );
}

function Toggle({ label, hint, checked, onChange, disabled }: { label: string; hint?: string; checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean }) {
  return (
    <label className={cn('flex items-start gap-2.5 text-sm', disabled && 'opacity-50')}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-cyc" />
      <span className="flex flex-col gap-0.5">
        <span className="font-medium">{label}</span>
        {hint ? <span className="text-ink-muted">{hint}</span> : null}
      </span>
    </label>
  );
}

const AREA_CLASS =
  'w-full rounded-[var(--radius-control)] bg-surface px-3 py-2.5 text-[0.9375rem] leading-relaxed text-ink ring-1 ring-line ring-inset placeholder:text-ink-muted/70 focus:ring-2 focus:ring-cyc focus:outline-none';

/** A large text box with a character count. */
function PromptArea({
  label,
  placeholder,
  hint,
  max,
  value,
  onChange,
  className,
  areaRef,
  toolbar,
  actions,
}: {
  label: string;
  placeholder: string;
  hint?: ReactNode;
  max: number;
  value: string;
  onChange: (value: string) => void;
  className?: string;
  areaRef?: React.RefObject<HTMLTextAreaElement | null>;
  toolbar?: ReactNode;
  actions?: ReactNode;
}) {
  const t = useTranslations('templates.editor');
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-3">
        <label htmlFor={id} className="text-sm font-medium">
          {label}
        </label>
        <span className="flex items-center gap-2">
          {actions}
          <span className={cn('text-xs tabular-nums', value.length > max * 0.9 ? 'text-danger' : 'text-ink-muted')}>{t('characters', { count: value.length, max })}</span>
        </span>
      </div>
      {toolbar}
      <textarea
        id={id}
        ref={areaRef}
        value={value}
        placeholder={placeholder}
        maxLength={max}
        aria-describedby={hint ? `${id}-hint` : undefined}
        onChange={(e) => onChange(e.target.value)}
        className={cn(AREA_CLASS, className)}
      />
      {hint ? (
        <p id={`${id}-hint`} className="text-sm text-ink-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

/** Keeps a textarea's cursor right behind an inserted placeholder. */
function useInsert(value: string, onChange: (value: string) => void, max: number) {
  const area = useRef<HTMLTextAreaElement>(null);
  const cursor = useRef<number | null>(null);
  useEffect(() => {
    if (cursor.current === null || !area.current) return;
    area.current.focus();
    area.current.setSelectionRange(cursor.current, cursor.current);
    cursor.current = null;
  }, [value]);
  const insert = (token: string) => {
    const el = area.current;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    if (value.length - (end - start) + token.length > max) return;
    cursor.current = start + token.length;
    onChange(value.slice(0, start) + token + value.slice(end));
  };
  return { area, insert };
}

function PlaceholderChips({ keys, onInsert }: { keys: readonly CustomPlaceholder[]; onInsert: (token: string) => void }) {
  const t = useTranslations('templates.editor');
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-xs">
      <span className="text-ink-muted">{t('insert')}</span>
      {keys.map((key) => (
        <button
          key={key}
          type="button"
          title={t(`placeholders.${key}`)}
          onClick={() => onInsert(`{${key}}`)}
          className="rounded-full bg-cyc-soft px-2.5 py-1 font-mono font-medium text-ink ring-1 ring-cyc/30 hover:ring-cyc"
        >
          {`{${key}}`}
        </button>
      ))}
    </div>
  );
}

/** A prompt box with buttons that put a placeholder where the cursor is. */
function PromptField({
  label,
  placeholder,
  value,
  onChange,
  max,
  className,
  hint,
  productHint,
  actions,
}: {
  label: string;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
  max: number;
  className?: string;
  hint?: string;
  /** Say whether Ellie adds the product line (image prompts). */
  productHint?: boolean;
  actions?: ReactNode;
}) {
  const t = useTranslations('templates.editor');
  const { area, insert } = useInsert(value, onChange, max);
  const placed = usesPlaceholder(value, 'product') || usesPlaceholder(value, 'name');
  return (
    <PromptArea
      label={label}
      placeholder={placeholder}
      max={max}
      value={value}
      onChange={onChange}
      areaRef={area}
      className={className}
      actions={actions}
      hint={productHint ? (placed ? t('productPlaced', { product: '{product}' }) : t('productAdded', { product: '{product}' })) : hint}
      toolbar={<PlaceholderChips keys={CUSTOM_PLACEHOLDERS} onInsert={insert} />}
    />
  );
}

/** A carousel's slides, each with its own prompt; reorder, add and remove. */
function SlidesField({ slides, onChange }: { slides: Draft['slides']; onChange: (slides: Draft['slides']) => void }) {
  const t = useTranslations('templates.editor');
  const move = (from: number, to: number) => {
    const next = [...slides];
    const [slide] = next.splice(from, 1);
    next.splice(to, 0, slide!);
    onChange(next);
  };
  const iconButton = 'grid size-8 place-items-center rounded-full text-ink-muted hover:bg-backdrop hover:text-ink disabled:opacity-30 disabled:hover:bg-transparent';
  return (
    <ol className="flex flex-col gap-4">
      {slides.map((slide, i) => (
        <li key={i} className="rounded-[var(--radius-control)] bg-backdrop/60 p-4 ring-1 ring-line">
          <PromptField
            label={t('slide', { number: i + 1 })}
            placeholder={t('slidePlaceholder', { product: '{product}' })}
            value={slide.prompt}
            onChange={(prompt) => onChange(slides.map((s, j) => (j === i ? { prompt } : s)))}
            max={CUSTOM_TEMPLATE_LIMITS.slidePrompt}
            className="min-h-28 bg-surface"
            actions={
              <span className="flex items-center">
                <button type="button" className={iconButton} aria-label={t('moveUp')} title={t('moveUp')} disabled={i === 0} onClick={() => move(i, i - 1)}>
                  <ArrowUp aria-hidden className="size-4" />
                </button>
                <button type="button" className={iconButton} aria-label={t('moveDown')} title={t('moveDown')} disabled={i === slides.length - 1} onClick={() => move(i, i + 1)}>
                  <ArrowDown aria-hidden className="size-4" />
                </button>
                <button
                  type="button"
                  className={iconButton}
                  aria-label={t('removeSlide')}
                  title={t('removeSlide')}
                  disabled={slides.length <= CUSTOM_TEMPLATE_LIMITS.minSlides}
                  onClick={() => onChange(slides.filter((_, j) => j !== i))}
                >
                  <Trash2 aria-hidden className="size-4" />
                </button>
              </span>
            }
          />
        </li>
      ))}
      {slides.length < CUSTOM_TEMPLATE_LIMITS.maxSlides ? (
        <li>
          <Button type="button" variant="secondary" size="sm" onClick={() => onChange([...slides, { prompt: '' }])}>
            <Plus aria-hidden className="size-4" />
            {t('addSlide')}
          </Button>
        </li>
      ) : null}
    </ol>
  );
}

/** The post's description and hashtags: written by Ellie per product, or the user's own for every product. */
function CopyFields({ value, onChange }: { value: Draft['copy']; onChange: (copy: Draft['copy']) => void }) {
  const t = useTranslations('templates.editor');
  const fixed = value.mode === 'fixed';
  const max = fixed ? CUSTOM_TEMPLATE_LIMITS.caption : CUSTOM_TEMPLATE_LIMITS.direction;
  const { area, insert } = useInsert(value.caption, (caption) => onChange({ ...value, caption }), max);
  return (
    <div className="flex flex-col gap-5">
      <SegmentedControl
        label={t('steps.copy')}
        value={value.mode}
        onChange={(mode) => onChange({ ...value, mode })}
        options={[
          { value: 'product', label: t('copyModes.product') },
          { value: 'fixed', label: t('copyModes.fixed') },
        ]}
        className="self-start"
      />
      <PromptArea
        label={fixed ? t('caption') : t('direction')}
        placeholder={fixed ? t('captionPlaceholder', { product: '{product}' }) : t('directionPlaceholder')}
        hint={fixed ? undefined : t('directionHint')}
        max={max}
        value={value.caption}
        onChange={(caption) => onChange({ ...value, caption })}
        areaRef={area}
        className={fixed ? 'min-h-28' : 'min-h-20'}
        toolbar={fixed ? <PlaceholderChips keys={['product', 'name', 'brand']} onInsert={insert} /> : undefined}
      />
      <HashtagField
        value={value.hashtags}
        onChange={(hashtags) => onChange({ ...value, hashtags })}
        hint={fixed ? t('hashtagsHintFixed', { max: CUSTOM_TEMPLATE_LIMITS.hashtags }) : t('hashtagsHintProduct', { max: CUSTOM_TEMPLATE_LIMITS.hashtags })}
      />
    </div>
  );
}

/** Hashtags as chips: type, then Enter, space or comma. */
function HashtagField({ value, onChange, hint }: { value: string[]; onChange: (tags: string[]) => void; hint: string }) {
  const t = useTranslations('templates.editor');
  const id = useId();
  const [text, setText] = useState('');
  const full = value.length >= CUSTOM_TEMPLATE_LIMITS.hashtags;
  // A pasted "#a #b, c" becomes three tags; each is cut to the letter limit, the rest past the maximum is left out.
  const add = (raw: string) => {
    setText('');
    const next = [...value];
    for (const tag of splitHashtags(raw).map((t) => t.slice(0, CUSTOM_TEMPLATE_LIMITS.hashtag + 1))) {
      if (next.length >= CUSTOM_TEMPLATE_LIMITS.hashtags) break;
      if (!next.includes(tag)) next.push(tag);
    }
    if (next.length !== value.length) onChange(next);
  };
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {t('hashtags')}
      </label>
      <div className="flex min-h-11 flex-wrap items-center gap-1.5 rounded-[var(--radius-control)] bg-surface px-2 py-1.5 ring-1 ring-line ring-inset focus-within:ring-2 focus-within:ring-cyc">
        {value.map((tag) => (
          <span key={tag} className="inline-flex items-center gap-1 rounded-full bg-cyc-soft py-0.5 pr-1 pl-2.5 text-sm font-medium">
            {tag}
            <button type="button" aria-label={t('removeHashtag', { tag })} onClick={() => onChange(value.filter((v) => v !== tag))} className="grid size-5 place-items-center rounded-full hover:bg-cyc/20">
              <X aria-hidden className="size-3.5" />
            </button>
          </span>
        ))}
        {!full ? (
          <input
            id={id}
            value={text}
            placeholder={value.length === 0 ? t('hashtagsPlaceholder') : undefined}
            onChange={(e) => {
              const next = e.target.value;
              if (/[\s,]$/.test(next)) add(next);
              else setText(next);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                add(text);
              } else if (e.key === 'Backspace' && !text && value.length) {
                onChange(value.slice(0, -1));
              }
            }}
            onPaste={(e) => {
              const pasted = e.clipboardData.getData('text');
              if (/[\s,#]/.test(pasted.trim().slice(1))) {
                e.preventDefault();
                add(text + pasted);
              }
            }}
            onBlur={() => text && add(text)}
            className="h-8 min-w-40 flex-1 bg-transparent px-1 text-[0.9375rem] outline-none placeholder:text-ink-muted/70"
          />
        ) : null}
      </div>
      <p className="text-sm text-ink-muted">{hint}</p>
    </div>
  );
}

/** Per scene category: which presets go with the template, and which one is used by default. */
function SceneLinksFields({ draft, onChange }: { draft: Draft; onChange: (scene: Draft['scene']) => void }) {
  const t = useTranslations('templates.editor');
  // Same cache entry as the Studio's scene pickers.
  const library = useQuery({ queryKey: ['prompt-library'], queryFn: () => apiFetch<PromptLibraryDto>(PROMPT_LIBRARY_API), staleTime: 10 * 60_000 });
  const categories = SCENE_CATEGORIES;

  const setLink = (category: SceneCategory, link: SceneLink | null) => {
    const next = { ...draft.scene };
    if (link) next[category] = link;
    else delete next[category];
    onChange(next);
  };

  return (
    <div className="grid gap-5 sm:grid-cols-2">
      {categories.map((category) => {
        const presets = library.data?.[category] ?? [];
        const link = draft.scene[category];
        const allowed = link?.allowed ?? [];
        return (
          <div key={category} className="flex flex-col gap-2">
            <MultiPickerField
              label={t(`categories.${category}`)}
              dialogTitle={t('linkDialog', { category: t(`categories.${category}`).toLowerCase() })}
              placeholder={t('notLinked')}
              closeLabel={t('close')}
              doneLabel={t('done')}
              values={allowed}
              max={CUSTOM_TEMPLATE_LIMITS.presetsPerCategory}
              onChange={(keys) => setLink(category, keys.length > 0 ? { allowed: keys, default: link?.default && keys.includes(link.default) ? link.default : null } : null)}
              options={presets.map((preset) => ({ value: preset.key, title: preset.label, description: preset.description, imageUrl: preset.previewUrl }))}
              footer={
                <div className="flex gap-4 text-sm font-medium">
                  <button type="button" className="text-cyc hover:underline" onClick={() => setLink(category, { allowed: presets.slice(0, CUSTOM_TEMPLATE_LIMITS.presetsPerCategory).map((p) => p.key), default: link?.default ?? null })}>
                    {t('linkAll')}
                  </button>
                  <button type="button" className="text-ink-muted hover:underline" onClick={() => setLink(category, null)}>
                    {t('linkNone')}
                  </button>
                </div>
              }
            />
            {link ? (
              <label className="flex items-center gap-2 text-sm text-ink-muted">
                {t('default')}
                <select
                  value={link.default ?? ''}
                  onChange={(e) => setLink(category, { allowed, default: e.target.value || null })}
                  className="h-9 min-w-0 flex-1 rounded-[var(--radius-control)] bg-surface px-2 text-sm text-ink ring-1 ring-line ring-inset focus:ring-2 focus:ring-cyc focus:outline-none"
                >
                  <option value="">{t('defaultNone')}</option>
                  {presets
                    .filter((preset) => allowed.includes(preset.key))
                    .map((preset) => (
                      <option key={preset.key} value={preset.key}>
                        {preset.label}
                      </option>
                    ))}
                </select>
              </label>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

