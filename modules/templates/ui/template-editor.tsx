'use client';

import { useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { AspectRatio } from '@ellie/mod-models/contracts';
import { PROMPT_LIBRARY_API, SCENE_CATEGORIES, type PromptLibraryDto, type SceneCategory } from '@ellie/mod-prompt-library/contracts';
import { ApiError, Button, FormError, MultiPickerField, TextField, apiFetch, cn } from '@ellie/ui';
import {
  CUSTOM_PLACEHOLDERS,
  CUSTOM_TEMPLATE_LIMITS,
  SaveCustomTemplateInput,
  TemplateTextMode,
  type CustomPlaceholder,
  type CustomTemplateDto,
  type SceneLink,
} from '../contracts';
import { useCustomTemplate, useDeleteCustomTemplate, useSaveCustomTemplate } from './use-custom-templates';

type Draft = SaveCustomTemplateInput;

const EMPTY: Draft = {
  name: '',
  description: '',
  positivePrompt: '',
  negativePrompt: '',
  person: false,
  scene: {},
  text: { modes: ['none', 'in-model', 'overlay'], headline: true, cta: true, offer: true },
  productIds: null,
  aspectRatio: '9:16',
  standardNegatives: true,
  safeArea: true,
};

function toDraft(template: CustomTemplateDto): Draft {
  const { id: _id, templateId: _templateId, revision: _revision, createdAt: _createdAt, updatedAt: _updatedAt, ...draft } = template;
  return draft;
}

const usesPlaceholder = (prompt: string, key: CustomPlaceholder) => new RegExp(`\\{\\s*${key}\\s*\\}`, 'i').test(prompt);

export interface TemplateEditorProps {
  /** Absent = a new template. */
  templateId?: string;
  /** Product multi-select from the products module, composed in by the page. */
  renderProductSelect: (label: string, value: string[], onChange: (productIds: string[]) => void, max: number) => ReactNode;
}

/** Make or edit one of your own templates: the master prompt and what it may be combined with. */
export function TemplateEditor({ templateId, renderProductSelect }: TemplateEditorProps) {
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
  return <EditorForm key={existing.data?.id ?? 'new'} template={existing.data} renderProductSelect={renderProductSelect} />;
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

function EditorForm({ template, renderProductSelect }: { template?: CustomTemplateDto; renderProductSelect: TemplateEditorProps['renderProductSelect'] }) {
  const t = useTranslations('templates.editor');
  const router = useRouter();
  const save = useSaveCustomTemplate();
  const remove = useDeleteCustomTemplate();
  const [draft, setDraft] = useState<Draft>(template ? toDraft(template) : EMPTY);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const set = (patch: Partial<Draft>) => setDraft((prev) => ({ ...prev, ...patch }));

  async function submit() {
    setError(null);
    const parsed = SaveCustomTemplateInput.safeParse(draft);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? t('errors.generic'));
      return;
    }
    try {
      await save.mutateAsync({ id: template?.id, input: parsed.data });
      router.push('/templates');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('errors.generic'));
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

  return (
    <form
      className="flex flex-col gap-8"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <header className="flex flex-col gap-4">
        <BackLink />
        <div className="flex flex-wrap items-end justify-between gap-4">
          <h1 className="font-display text-[clamp(1.75rem,3.5vw,2.5rem)] leading-[1.05] font-semibold tracking-[-0.025em]">{template ? t('editTitle') : t('newTitle')}</h1>
          <Button type="submit" disabled={save.isPending}>
            {save.isPending ? t('saving') : t('save')}
          </Button>
        </div>
        <FormError message={error} />
      </header>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <Section title={t('sections.prompt')} hint={t('sections.promptHint')}>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField label={t('name')} placeholder={t('namePlaceholder')} maxLength={CUSTOM_TEMPLATE_LIMITS.name} value={draft.name} onChange={(e) => set({ name: e.target.value })} required />
            <TextField
              label={`${t('description')} · ${t('optional')}`}
              placeholder={t('descriptionPlaceholder')}
              maxLength={CUSTOM_TEMPLATE_LIMITS.description}
              value={draft.description}
              onChange={(e) => set({ description: e.target.value })}
            />
          </div>
          <PromptField value={draft.positivePrompt} onChange={(positivePrompt) => set({ positivePrompt })} person={draft.person} />
          <PromptArea
            label={t('negative')}
            placeholder={t('negativePlaceholder')}
            hint={t('negativeHint')}
            max={CUSTOM_TEMPLATE_LIMITS.negativePrompt}
            value={draft.negativePrompt}
            onChange={(negativePrompt) => set({ negativePrompt })}
            className="min-h-32"
          />
          <Check label={t('standardNegatives')} hint={t('standardNegativesHint')} checked={draft.standardNegatives} onChange={(standardNegatives) => set({ standardNegatives })} />
        </Section>

        <div className="flex flex-col gap-6">
          <Section title={t('sections.links')} hint={t('sections.linksHint')}>
            <Check
              label={t('person')}
              hint={t('personHint', { person: '{person}' })}
              checked={draft.person}
              onChange={(person) => {
                // Poses only make sense with a person.
                const { poses: _poses, ...scene } = draft.scene;
                set(person ? { person } : { person, scene });
              }}
            />
            <SceneLinksFields draft={draft} onChange={(scene) => set({ scene })} />
          </Section>

          <Section title={t('sections.text')} hint={t('sections.textHint')}>
            <TextUseFields value={draft.text} onChange={(text) => set({ text })} />
          </Section>

          <Section title={t('sections.products')} hint={t('sections.productsHint')}>
            <Choice
              name="products"
              options={[
                { value: 'all', label: t('allProducts') },
                { value: 'some', label: t('someProducts') },
              ]}
              value={draft.productIds ? 'some' : 'all'}
              onChange={(v) => set({ productIds: v === 'all' ? null : (draft.productIds ?? []) })}
            />
            {draft.productIds ? renderProductSelect(t('chooseProducts'), draft.productIds, (productIds) => set({ productIds }), CUSTOM_TEMPLATE_LIMITS.products) : null}
          </Section>

          <Section title={t('sections.format')}>
            <label className="flex flex-col gap-1.5 text-sm font-medium">
              {t('aspectRatio')}
              <select
                value={draft.aspectRatio}
                onChange={(e) => set({ aspectRatio: e.target.value })}
                className="h-11 rounded-[var(--radius-control)] bg-surface px-3 text-[0.9375rem] font-normal ring-1 ring-line ring-inset focus:ring-2 focus:ring-cyc focus:outline-none"
              >
                {AspectRatio.options.map((ratio) => (
                  <option key={ratio} value={ratio}>
                    {ratio}
                  </option>
                ))}
              </select>
            </label>
            <Check label={t('safeArea')} hint={t('safeAreaHint')} checked={draft.safeArea} onChange={(safeArea) => set({ safeArea })} />
          </Section>
        </div>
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
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? t('saving') : t('save')}
        </Button>
      </footer>
    </form>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-5 rounded-[var(--radius-panel)] bg-surface p-5 ring-1 ring-line sm:p-6">
      <div className="flex flex-col gap-1">
        <h2 className="font-display text-lg font-semibold">{title}</h2>
        {hint ? <p className="text-sm text-ink-muted">{hint}</p> : null}
      </div>
      {children}
    </section>
  );
}

function Check({ label, hint, checked, onChange, disabled }: { label: string; hint?: string; checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean }) {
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

function Choice({ name, options, value, onChange }: { name: string; options: { value: string; label: string }[]; value: string; onChange: (value: string) => void }) {
  return (
    <div role="radiogroup" className="flex flex-col gap-2">
      {options.map((option) => (
        <label key={option.value} className="flex items-center gap-2.5 text-sm font-medium">
          <input type="radio" name={name} checked={value === option.value} onChange={() => onChange(option.value)} className="size-4 accent-cyc" />
          {option.label}
        </label>
      ))}
    </div>
  );
}

const AREA_CLASS =
  'rounded-[var(--radius-control)] bg-surface px-3 py-2.5 text-[0.9375rem] leading-relaxed text-ink ring-1 ring-line ring-inset placeholder:text-ink-muted/70 focus:ring-2 focus:ring-cyc focus:outline-none';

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
}) {
  const t = useTranslations('templates.editor');
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-sm font-medium">
          {label}
        </label>
        <span className={cn('text-xs tabular-nums', value.length > max ? 'text-danger' : 'text-ink-muted')}>{t('characters', { count: value.length, max })}</span>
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

/** The master prompt, with buttons that put a placeholder where the cursor is. */
function PromptField({ value, onChange, person }: { value: string; onChange: (value: string) => void; person: boolean }) {
  const t = useTranslations('templates.editor');
  const area = useRef<HTMLTextAreaElement>(null);
  // After inserting, the cursor goes right behind the placeholder (once React has rendered the new text).
  const cursor = useRef<number | null>(null);
  useEffect(() => {
    if (cursor.current === null || !area.current) return;
    area.current.focus();
    area.current.setSelectionRange(cursor.current, cursor.current);
    cursor.current = null;
  }, [value]);

  const insert = (key: CustomPlaceholder) => {
    const token = `{${key}}`;
    const el = area.current;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    if (value.length - (end - start) + token.length > CUSTOM_TEMPLATE_LIMITS.positivePrompt) return;
    cursor.current = start + token.length;
    onChange(value.slice(0, start) + token + value.slice(end));
  };

  const placed = usesPlaceholder(value, 'product') || usesPlaceholder(value, 'name');
  const keys = CUSTOM_PLACEHOLDERS.filter((key) => key !== 'person' || person);
  return (
    <PromptArea
      label={t('positive')}
      placeholder={t('positivePlaceholder', { product: '{product}' })}
      max={CUSTOM_TEMPLATE_LIMITS.positivePrompt}
      value={value}
      onChange={onChange}
      areaRef={area}
      className="min-h-[22rem]"
      hint={placed ? t('productPlaced', { product: '{product}' }) : t('productAdded', { product: '{product}' })}
      toolbar={
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-ink-muted">{t('insert')}</span>
          {keys.map((key) => (
            <button
              key={key}
              type="button"
              title={t(`placeholders.${key}`)}
              onClick={() => insert(key)}
              className="rounded-full bg-cyc-soft px-2.5 py-1 font-mono font-medium text-ink ring-1 ring-cyc/30 hover:ring-cyc"
            >
              {`{${key}}`}
            </button>
          ))}
        </div>
      }
    />
  );
}

/** Per scene category: which presets go with the template, and which one is used by default. */
function SceneLinksFields({ draft, onChange }: { draft: Draft; onChange: (scene: Draft['scene']) => void }) {
  const t = useTranslations('templates.editor');
  // Same cache entry as the Studio's scene pickers.
  const library = useQuery({ queryKey: ['prompt-library'], queryFn: () => apiFetch<PromptLibraryDto>(PROMPT_LIBRARY_API), staleTime: 10 * 60_000 });
  const categories = SCENE_CATEGORIES.filter((category) => category !== 'poses' || draft.person);

  const setLink = (category: SceneCategory, link: SceneLink | null) => {
    const next = { ...draft.scene };
    if (link) next[category] = link;
    else delete next[category];
    onChange(next);
  };

  return (
    <div className="flex flex-col gap-4">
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
              <label className="flex flex-wrap items-center gap-2 pl-1 text-sm text-ink-muted">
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

/** How text may get on the image, and which texts. */
function TextUseFields({ value, onChange }: { value: Draft['text']; onChange: (text: Draft['text']) => void }) {
  const t = useTranslations('templates.editor');
  const withText = value.modes.some((mode) => mode !== 'none');
  const toggleMode = (mode: TemplateTextMode, on: boolean) => {
    const modes = TemplateTextMode.options.filter((m) => (m === mode ? on : value.modes.includes(m)));
    // At least one option stays on.
    if (modes.length > 0) onChange({ ...value, modes });
  };
  return (
    <div className="grid gap-5 sm:grid-cols-2">
      <fieldset className="flex flex-col gap-2.5">
        <legend className="mb-2.5 text-xs font-semibold tracking-wide text-ink-muted uppercase">{t('textModesLabel')}</legend>
        {TemplateTextMode.options.map((mode) => (
          <Check key={mode} label={t(`textModes.${mode}`)} checked={value.modes.includes(mode)} onChange={(on) => toggleMode(mode, on)} />
        ))}
      </fieldset>
      <fieldset className="flex flex-col gap-2.5">
        <legend className="mb-2.5 text-xs font-semibold tracking-wide text-ink-muted uppercase">{t('textFieldsLabel')}</legend>
        {(['headline', 'cta', 'offer'] as const).map((field) => (
          <Check key={field} label={t(`textFields.${field}`)} checked={withText && value[field]} disabled={!withText} onChange={(on) => onChange({ ...value, [field]: on })} />
        ))}
      </fieldset>
    </div>
  );
}
