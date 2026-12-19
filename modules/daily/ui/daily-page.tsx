'use client';

import { Check, ChevronDown, Copy, Download, X } from 'lucide-react';
import Link from 'next/link';
import { useFormatter, useTranslations } from 'next-intl';
import { useEffect, useState, type ReactNode } from 'react';
import { ApiError, Button, FormError, SegmentedControl, cn } from '@ellie/ui';
import { formatOffer, type CarouselLanguage, type Offer } from '@ellie/mod-prompt-engine/contracts';
import { commercialEvent, eventWindow, formatEventDay, localToday as browserToday, postDay } from '@ellie/mod-templates/contracts';
import {
  DAILY_TEMPLATES,
  DailyScheduleInput,
  MAX_DAILY_PRODUCTS,
  type DailyEntryDto,
  type DailyPinDto,
  type DailyRunDto,
  type DailyScheduleDto,
} from '../contracts';
import {
  downloadUrlFor,
  useAddDailyPin,
  useClearDailyToday,
  useDailyPins,
  useDailyPreview,
  useDailySchedule,
  useDailyToday,
  useImageModels,
  useProductNames,
  useRemoveDailyPin,
  useRunDailyNow,
  useSaveDailySchedule,
  useOwnTemplates,
  useTemplatePreviews,
} from './use-daily';

export interface DealResult {
  offer: Offer | null;
  /** Why the deal can't be used yet (e.g. a sale price above the standard price). */
  problem: string | null;
}

export interface DailyPageProps {
  /** `onChange(null)` = no product chosen (the picker offers to clear the choice). */
  renderProductPicker: (value: string | null, onChange: (productId: string | null) => void) => ReactNode;
  /** The full deal editor (price action + bundle + free shipping) for one product. */
  renderDealEditor: (productId: string | null, language: CarouselLanguage, onChange: (deal: DealResult) => void) => ReactNode;
  renderAvatarPicker: (value: string | null, onChange: (avatarId: string | null, isSelf?: boolean) => void) => ReactNode;
  /** Optional: the post's TikTok scheduling status (plugged in by the page). */
  renderEntryStatus?: (entryId: string) => ReactNode;
  /** Optional: one line on the drop's TikTok scheduling (plugged in by the page). */
  renderDropStatus?: (run: DailyRunDto) => ReactNode;
}

const LANGUAGES = ['nl', 'en', 'de', 'fr'] as const;
const panel = 'flex flex-col gap-5 rounded-[var(--radius-panel)] bg-surface p-6 ring-1 ring-line';
const selectClass = 'h-11 rounded-[var(--radius-control)] bg-surface px-3 text-[0.9375rem] text-ink ring-1 ring-line ring-inset';

export function DailyPage({ renderProductPicker, renderAvatarPicker, renderDealEditor, renderEntryStatus, renderDropStatus }: DailyPageProps) {
  const t = useTranslations('daily');
  return (
    <div className="flex flex-col gap-10">
      <header className="flex max-w-2xl flex-col gap-2">
        <h1 className="font-display text-[clamp(2rem,4vw,3rem)] leading-[1.05] font-semibold tracking-[-0.025em]">{t('title')}</h1>
        <p className="text-ink-muted">{t('intro')}</p>
        {/* The post-scheduler's /extension page (EXTENSION_PAGE_PATH; daily can't import that module: it depends on daily). */}
        <Link className="self-start text-sm font-medium text-cyc-strong underline" href="/extension">
          {t('extensionLink')}
        </Link>
      </header>
      {/* The drop first: it's what you come for. Settings and extras follow. */}
      <TodayFeed renderEntryStatus={renderEntryStatus} renderDropStatus={renderDropStatus} />
      {/* minmax(0, …): a long product name must not widen its column (a bare fr track grows to its content). */}
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <ScheduleForm renderAvatarPicker={renderAvatarPicker} />
        <Pins renderProductPicker={renderProductPicker} renderDealEditor={renderDealEditor} />
      </div>
    </div>
  );
}

// ---------- settings ----------

function ScheduleForm({ renderAvatarPicker }: Pick<DailyPageProps, 'renderAvatarPicker'>) {
  const t = useTranslations('daily');
  const schedule = useDailySchedule();
  if (!schedule.data) return <section className={panel}>{schedule.isError ? <p className="text-danger">{t('error')}</p> : <p className="text-ink-muted">{t('loading')}</p>}</section>;
  return <ScheduleFields initial={schedule.data} renderAvatarPicker={renderAvatarPicker} />;
}

function ScheduleFields({ initial, renderAvatarPicker }: { initial: DailyScheduleDto } & Pick<DailyPageProps, 'renderAvatarPicker'>) {
  const t = useTranslations('daily');
  const models = useImageModels();
  const save = useSaveDailySchedule();
  const [form, setForm] = useState<DailyScheduleInput>(() => ({
    enabled: initial.enabled,
    productCount: initial.productCount,
    runHour: initial.runHour,
    timezone: initial.saved ? initial.timezone : Intl.DateTimeFormat().resolvedOptions().timeZone,
    modelKey: initial.modelKey,
    language: initial.language,
    avatarId: initial.avatarId,
    templates: initial.templates,
    templateSource: initial.templateSource,
    customTemplates: initial.customTemplates,
    startBy: initial.startBy,
    delivery: initial.delivery,
  }));
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const set = <K extends keyof DailyScheduleInput>(key: K, value: DailyScheduleInput[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setSavedAt(null);
  };

  async function onSave() {
    setError(null);
    const parsed = DailyScheduleInput.safeParse(form);
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? t('error'));
    try {
      await save.mutateAsync(parsed.data);
      setSavedAt(Date.now());
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    }
  }

  const startBy = form.startBy ?? 'hour';
  return (
    <section className={panel} aria-labelledby="daily-settings">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="daily-settings" className="font-display text-xl font-semibold">{t('settings.title')}</h2>
        <label className="inline-flex cursor-pointer items-center gap-2.5 text-sm font-medium">
          <input type="checkbox" role="switch" className="peer sr-only" checked={form.enabled} onChange={(e) => set('enabled', e.target.checked)} />
          <span aria-hidden className="relative h-6 w-11 rounded-full bg-line transition-colors peer-checked:bg-cyc peer-focus-visible:ring-2 peer-focus-visible:ring-cyc peer-focus-visible:ring-offset-2 after:absolute after:top-0.5 after:left-0.5 after:size-5 after:rounded-full after:bg-white after:shadow after:transition-transform peer-checked:after:translate-x-5" />
          {t('settings.enabled')}
        </label>
      </div>
      <FormError message={error} />

      <TemplateChoice form={form} set={set} />

      <div className="grid gap-5 sm:grid-cols-3">
        <Field label={t('settings.productCount')}>
          <input
            type="number"
            min={1}
            max={MAX_DAILY_PRODUCTS}
            className={selectClass}
            value={form.productCount}
            onChange={(e) => set('productCount', Math.max(1, Math.min(MAX_DAILY_PRODUCTS, Number(e.target.value) || 1)))}
          />
        </Field>
        <Field label={t('settings.startBy')}>
          <select className={selectClass} value={startBy} onChange={(e) => set('startBy', e.target.value as 'hour' | 'extension')}>
            {(['hour', 'extension'] as const).map((key) => (
              <option key={key} value={key}>{t(`settings.startByOptions.${key}`)}</option>
            ))}
          </select>
        </Field>
        {startBy === 'hour' ? (
          <Field label={t('settings.runHour')}>
            <select className={selectClass} value={form.runHour} onChange={(e) => set('runHour', Number(e.target.value))}>
              {Array.from({ length: 24 }, (_, h) => (
                <option key={h} value={h}>{`${String(h).padStart(2, '0')}:00`}</option>
              ))}
            </select>
          </Field>
        ) : null}
      </div>
      <p className="-mt-2 text-sm text-ink-muted">{t(`settings.startByHint.${startBy}`)}</p>

      <details className="group rounded-[var(--radius-control)] ring-1 ring-line">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-medium [&::-webkit-details-marker]:hidden">
          {t('settings.more')}
          <ChevronDown aria-hidden className="size-4 text-ink-muted transition-transform group-open:rotate-180" />
        </summary>
        <div className="flex flex-col gap-5 px-4 pb-4">
          <div className="grid gap-5 sm:grid-cols-2">
            <Field label={t('settings.model')}>
              <select className={selectClass} value={form.modelKey} onChange={(e) => set('modelKey', e.target.value)}>
                {(models.data ?? []).map((m) => (
                  <option key={m.key} value={m.key}>{m.displayName}</option>
                ))}
              </select>
            </Field>
            <Field label={t('settings.language')}>
              <select className={selectClass} value={form.language} onChange={(e) => set('language', e.target.value as DailyScheduleInput['language'])}>
                {LANGUAGES.map((l) => (
                  <option key={l} value={l}>{t(`settings.languages.${l}`)}</option>
                ))}
              </select>
            </Field>
            <Field label={t('settings.delivery')} hint={t(`settings.deliveryHint.${form.delivery ?? 'batch'}`)}>
              <select className={selectClass} value={form.delivery ?? 'batch'} onChange={(e) => set('delivery', e.target.value as 'batch' | 'direct')}>
                {(['batch', 'direct'] as const).map((key) => (
                  <option key={key} value={key}>{t(`settings.deliveryOptions.${key}`)}</option>
                ))}
              </select>
            </Field>
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-medium">{t('settings.avatar')}</span>
            {renderAvatarPicker(form.avatarId, (id, isSelf) => {
              if (isSelf) return setError(t('settings.selfAvatar'));
              set('avatarId', id);
            })}
          </div>
        </div>
      </details>

      <div className="flex flex-wrap items-center gap-3 border-t border-line pt-5">
        <Button onClick={() => void onSave()} disabled={save.isPending}>{t('settings.save')}</Button>
        {savedAt ? <span className="inline-flex items-center gap-1 text-sm text-cyc-strong"><Check aria-hidden className="size-4" />{t('settings.saved')}</span> : null}
        {initial.saved ? <RunNow /> : null}
      </div>
    </section>
  );
}

type SetField = <K extends keyof DailyScheduleInput>(key: K, value: DailyScheduleInput[K]) => void;

/** Ellie's post templates, or the user's own templates (which bring their own products). */
function TemplateChoice({ form, set }: { form: DailyScheduleInput; set: SetField }) {
  const t = useTranslations('daily.settings');
  const td = useTranslations('daily');
  const previews = useTemplatePreviews();
  const own = useOwnTemplates();
  const toggleStandard = (id: (typeof DAILY_TEMPLATES)[number]) =>
    set('templates', form.templates.includes(id) ? form.templates.filter((x) => x !== id) : DAILY_TEMPLATES.filter((x) => x === id || form.templates.includes(x)));
  const toggleOwn = (id: string) =>
    set('customTemplates', form.customTemplates.includes(id) ? form.customTemplates.filter((x) => x !== id) : [...form.customTemplates, id]);

  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="mb-3 text-sm font-medium">{t('templates')}</legend>
      <SegmentedControl
        label={t('templates')}
        value={form.templateSource}
        onChange={(source) => set('templateSource', source)}
        options={[
          { value: 'standard', label: t('sources.standard') },
          { value: 'custom', label: t('sources.custom') },
        ]}
        className="self-start"
      />
      {form.templateSource === 'standard' ? (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
            {DAILY_TEMPLATES.map((id) => {
              const on = form.templates.includes(id);
              const image = previews.data?.[id];
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={on}
                  title={td(`templateHints.${id}`)}
                  onClick={() => toggleStandard(id)}
                  className={cn(
                    'relative flex flex-col overflow-hidden rounded-[var(--radius-panel)] text-left ring-inset transition-shadow',
                    on ? 'ring-2 ring-cyc' : 'ring-1 ring-line hover:ring-ink/30',
                  )}
                >
                  {image ? (
                    <span className="aspect-square w-full bg-backdrop">
                      <img src={image} alt="" loading="lazy" className={cn('size-full object-cover transition-opacity', on ? '' : 'opacity-60')} />
                    </span>
                  ) : null}
                  <TemplateName id={id} hasImage={Boolean(image)} />
                  <CheckMark on={on} />
                </button>
              );
            })}
          </div>
          <p className="text-sm text-ink-muted">{t('templatesHint')}</p>
        </>
      ) : own.data && own.data.length === 0 ? (
        <div className="flex flex-col items-start gap-3 rounded-[var(--radius-control)] border border-dashed border-ink-muted/40 p-4 text-sm text-ink-muted">
          {t('ownEmpty')}
          <Link href="/templates/new" className="font-medium text-cyc-strong underline">{t('ownNew')}</Link>
        </div>
      ) : (
        <>
          <ul className="grid gap-2 sm:grid-cols-2">
            {(own.data ?? []).map((template) => {
              const on = form.customTemplates.includes(template.templateId);
              return (
                <li key={template.id}>
                  <button
                    type="button"
                    aria-pressed={on}
                    onClick={() => toggleOwn(template.templateId)}
                    className={cn(
                      'relative flex w-full flex-col gap-0.5 rounded-[var(--radius-control)] p-3 pr-10 text-left ring-inset transition-shadow',
                      on ? 'bg-cyc-soft ring-2 ring-cyc' : 'ring-1 ring-line hover:ring-ink/30',
                    )}
                  >
                    <span className="font-medium">{template.name}</span>
                    <span className="text-xs text-ink-muted">
                      {[
                        template.format === 'carousel' ? t('ownSlides', { count: template.slides.length }) : t('ownImage'),
                        template.productIds ? t('ownProducts', { count: template.productIds.length }) : t('ownAllProducts'),
                      ].join(' · ')}
                    </span>
                    <OwnTemplateSeason events={template.events} leadDays={template.eventLeadDays} />
                    <CheckMark on={on} />
                  </button>
                </li>
              );
            })}
          </ul>
          <p className="text-sm text-ink-muted">{t('ownHint')}</p>
        </>
      )}
    </fieldset>
  );
}

function TemplateName({ id, hasImage }: { id: (typeof DAILY_TEMPLATES)[number]; hasImage: boolean }) {
  const t = useTranslations('daily');
  return <span className={cn('p-2.5 text-sm font-medium', !hasImage && 'pr-10')}>{t(`templates.${id}`)}</span>;
}

function CheckMark({ on }: { on: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        'absolute top-2 right-2 grid size-6 place-items-center rounded-full ring-1 transition-colors',
        on ? 'bg-cyc text-white ring-cyc' : 'bg-surface/90 text-transparent ring-line',
      )}
    >
      <Check className="size-4" />
    </span>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-sm font-medium">{label}</span>
      {children}
      {hint ? <span className="text-sm text-ink-muted">{hint}</span> : null}
    </label>
  );
}

/** Two steps, like Generate: the first click shows what it costs, the second makes it. */
function RunNow() {
  const t = useTranslations('daily.run');
  const [asking, setAsking] = useState(false);
  const preview = useDailyPreview(asking);
  const run = useRunDailyNow();
  const [error, setError] = useState<string | null>(null);
  const format = useFormatter();

  if (!asking) {
    return (
      <Button variant="secondary" onClick={() => { setError(null); setAsking(true); }}>
        {t('now')}
      </Button>
    );
  }
  const p = preview.data;
  const tooExpensive = p ? !p.affordable : false;
  return (
    <div className="flex basis-full flex-col gap-2 rounded-[var(--radius-control)] bg-backdrop p-3">
      {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
      {p && !p.canRunToday ? <p className="text-sm">{t('alreadyToday')}</p> : null}
      {p && p.canRunToday ? (
        <p className="text-sm">
          {p.funding === 'custom'
            ? t('previewCustom', { products: p.products, images: p.images, eur: p.eur === null ? '—' : format.number(p.eur, { style: 'currency', currency: 'EUR', maximumFractionDigits: p.eur < 1 ? 3 : 2 }) })
            : t('preview', { products: p.products, images: p.images, credits: p.credits, available: p.available })}
        </p>
      ) : null}
      {tooExpensive ? <p className="text-sm text-danger">{t(p?.funding === 'custom' ? 'overCap' : 'notEnough')}</p> : null}
      <div className="flex gap-2">
        <Button
          disabled={!p || !p.canRunToday || tooExpensive || run.isPending}
          onClick={async () => {
            try {
              await run.mutateAsync();
              setAsking(false);
            } catch (e) {
              setError(e instanceof ApiError ? e.message : String(e));
            }
          }}
        >
          {t('confirm')}
        </Button>
        <Button variant="secondary" onClick={() => setAsking(false)}>{t('cancel')}</Button>
      </div>
    </div>
  );
}

// ---------- pins ----------

function Pins({ renderProductPicker, renderDealEditor }: Pick<DailyPageProps, 'renderProductPicker' | 'renderDealEditor'>) {
  const t = useTranslations('daily.pins');
  const pins = useDailyPins();
  const names = useProductNames();
  const schedule = useDailySchedule();
  const language: CarouselLanguage = schedule.data?.language ?? 'nl';
  const add = useAddDailyPin();
  const remove = useRemoveDailyPin();
  const [productId, setProductId] = useState<string | null>(null);
  const [deal, setDeal] = useState<DealResult>({ offer: null, problem: null });
  // A new key empties the deal editor after a product is added.
  const [resetKey, setResetKey] = useState(0);
  const [error, setError] = useState<string | null>(null);

  async function onAdd() {
    if (!productId || deal.problem) return;
    setError(null);
    try {
      await add.mutateAsync({ productId, offer: deal.offer });
      setProductId(null);
      setDeal({ offer: null, problem: null });
      setResetKey((k) => k + 1);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    }
  }

  return (
    <section className={panel} aria-labelledby="daily-pins">
      <div className="flex flex-col gap-1">
        <h2 id="daily-pins" className="font-display text-xl font-semibold">{t('title')}</h2>
        <p className="text-sm text-ink-muted">{t('intro')}</p>
      </div>
      <FormError message={error} />
      {renderProductPicker(productId, setProductId)}
      <div key={resetKey}>{renderDealEditor(productId, language, setDeal)}</div>
      <Button className="self-start" onClick={() => void onAdd()} disabled={!productId || Boolean(deal.problem) || add.isPending}>
        {t('add')}
      </Button>

      <ul className="flex flex-col divide-y divide-line">
        {(pins.data ?? []).length === 0 ? <li className="py-2 text-sm text-ink-muted">{t('empty')}</li> : null}
        {(pins.data ?? []).map((pin) => {
          const product = names.data?.get(pin.productId);
          return (
            <li key={pin.id} className="flex items-center justify-between gap-3 py-2">
              <span className="flex flex-col">
                <span className="font-medium">{product?.name ?? '…'}</span>
                {pin.offer ? <span className="text-sm text-ink-muted">{describeDeal(pin, product?.priceCents ?? null, language)}</span> : null}
              </span>
              <button
                type="button"
                aria-label={t('remove')}
                title={t('remove')}
                onClick={() => remove.mutate(pin.id)}
                className="grid size-8 place-items-center rounded-full text-ink-muted hover:bg-backdrop hover:text-ink"
              >
                <X aria-hidden className="size-4" />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The exact words the deal puts on the image: "1+2 GRATIS · GRATIS VERZENDING · € 14,95 (was € 19,95)". */
function describeDeal(pin: DailyPinDto, priceCents: number | null, language: CarouselLanguage): string {
  const result = formatOffer(pin.offer!, priceCents, language);
  if (!result.ok) return '';
  const { deal, bundle, shipping, price, wasPrice } = result.text;
  return [deal, bundle, shipping, price ? (wasPrice ? `${price} (was ${wasPrice})` : price) : null].filter(Boolean).join(' · ');
}

// ---------- feed ----------

function TodayFeed({ renderEntryStatus, renderDropStatus }: Pick<DailyPageProps, 'renderEntryStatus' | 'renderDropStatus'>) {
  const t = useTranslations('daily.feed');
  const today = useDailyToday();
  const schedule = useDailySchedule();
  const run = today.data?.run;
  return (
    <section className="flex flex-col gap-5" aria-labelledby="daily-feed">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 id="daily-feed" className="font-display text-2xl font-semibold">{t('title')}</h2>
        <div className="flex flex-wrap items-center gap-3">
          {run && run.status !== 'skipped' ? <Countdown expiresAt={run.expiresAt} /> : null}
          {run && run.runDate === localToday(schedule.data?.timezone) ? <ClearToday /> : null}
        </div>
      </div>
      {today.isPending ? <p className="text-ink-muted">…</p> : null}
      {today.isSuccess && !run ? <p className="text-ink-muted">{t('none')}</p> : null}
      {run && renderDropStatus ? renderDropStatus(run) : null}
      {run ? <RunView run={run} renderEntryStatus={renderEntryStatus} /> : null}
    </section>
  );
}

/** Today's date (YYYY-MM-DD) in the schedule's time zone, like the server's run date. */
function localToday(timeZone: string | undefined): string | null {
  if (!timeZone) return null;
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  } catch {
    return null;
  }
}

/** Two steps: deleting a drop (and its images) is never one click. */
function ClearToday() {
  const t = useTranslations('daily.feed');
  const clear = useClearDailyToday();
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!asking) {
    return (
      <Button variant="secondary" onClick={() => { setError(null); setAsking(true); }}>
        {t('clear')}
      </Button>
    );
  }
  return (
    <div className="flex basis-full flex-col gap-2 rounded-[var(--radius-control)] bg-backdrop p-3">
      <p className="text-sm">{t('clearAsk')}</p>
      {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
      <div className="flex gap-2">
        <Button
          disabled={clear.isPending}
          onClick={async () => {
            try {
              await clear.mutateAsync();
              setAsking(false);
            } catch (e) {
              setError(e instanceof ApiError ? e.message : String(e));
            }
          }}
        >
          {t('clearConfirm')}
        </Button>
        <Button variant="secondary" onClick={() => setAsking(false)}>{t('clearCancel')}</Button>
      </div>
    </div>
  );
}

/** When an event template takes part: "🎄 Christmas · in drops now" or "… · from 26 Oct". */
function OwnTemplateSeason({ events, leadDays }: { events: readonly string[]; leadDays: number | null }) {
  const t = useTranslations('daily.settings');
  if (events.length === 0) return null;
  const window = eventWindow(events, leadDays, postDay());
  const event = window ? commercialEvent(window.key) : undefined;
  if (!window || !event) return <span className="text-xs text-ink-muted">{t('ownNoDate')}</span>;
  const name = `${event.emoji} ${event.name}`;
  return (
    <span className={cn('text-xs', window.active ? 'font-medium text-cyc-strong' : 'text-ink-muted')}>
      {window.active ? t('ownInSeason', { event: name }) : t('ownResting', { event: name, from: formatEventDay(window.from, browserToday()) })}
    </span>
  );
}

function RunView({ run, renderEntryStatus }: { run: DailyRunDto } & Pick<DailyPageProps, 'renderEntryStatus'>) {
  const t = useTranslations('daily.feed');
  if (run.status === 'skipped') {
    const reason = run.skipReason && ['insufficient_credits', 'no_products', 'model_unavailable', 'no_templates', 'out_of_season'].includes(run.skipReason) ? run.skipReason : 'insufficient_credits';
    return <p className="rounded-[var(--radius-panel)] bg-softbox/20 p-4">{t(`skipped.${reason}`)}</p>;
  }
  if (run.status === 'planning' && run.entries.length === 0) return <p className="text-ink-muted">{t('planning')}</p>;
  return (
    <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
      {run.entries.map((entry) => (
        <li key={entry.id}>
          <EntryCard entry={entry} status={renderEntryStatus?.(entry.id)} />
        </li>
      ))}
    </ul>
  );
}

function Countdown({ expiresAt }: { expiresAt: string }) {
  const t = useTranslations('daily.feed');
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const left = Math.max(0, new Date(expiresAt).getTime() - now);
  const hours = Math.floor(left / 3_600_000);
  const minutes = Math.floor((left % 3_600_000) / 60_000);
  return <span className="rounded-full bg-softbox/25 px-3 py-1 text-sm font-medium">{t('expiresIn', { hours, minutes })}</span>;
}

function EntryCard({ entry, status }: { entry: DailyEntryDto; status?: ReactNode }) {
  const t = useTranslations('daily');
  const generating = entry.status === 'pending' || (entry.status === 'queued' && entry.images.length === 0 && (entry.jobStatus === 'queued' || entry.jobStatus === 'running' || entry.jobStatus === null));
  const failed = entry.status === 'failed' || (entry.status === 'queued' && entry.images.length === 0 && !generating);
  return (
    <article className="flex h-full flex-col gap-3 rounded-[var(--radius-panel)] bg-surface p-3 ring-1 ring-line">
      <div className={cn('grid gap-1.5', entry.images.length > 2 ? 'grid-cols-3' : entry.images.length === 2 ? 'grid-cols-2' : 'grid-cols-1')}>
        {entry.images.length > 0 ? (
          entry.images.map((image, i) => (
            <div key={image.assetId} className="relative">
              <img
                src={image.previewUrl}
                alt={entry.images.length > 1 ? t('feed.slide', { n: i + 1 }) : entry.productName}
                loading="lazy"
                decoding="async"
                className="w-full rounded-[calc(var(--radius-panel)-4px)] bg-backdrop object-cover"
                style={{ aspectRatio: `${image.width} / ${image.height}` }}
              />
              <DownloadButton assetId={image.assetId} />
            </div>
          ))
        ) : (
          <div className="grid aspect-[3/4] place-items-center rounded-[calc(var(--radius-panel)-4px)] bg-backdrop p-4 text-center text-sm text-ink-muted">
            {entry.status === 'skipped' ? t('feed.skippedEntry') : failed ? (entry.error ?? t('feed.failed')) : t('feed.generating')}
          </div>
        )}
      </div>
      <div className="flex items-center justify-between gap-2 px-1">
        <span className="truncate font-medium">{entry.productName}</span>
        <span className="max-w-[50%] shrink-0 truncate rounded-full bg-backdrop px-2.5 py-0.5 text-xs font-medium text-ink-muted">{entry.templateName ?? t(`templates.${entry.templateId as (typeof DAILY_TEMPLATES)[number]}`)}</span>
      </div>
      {entry.status === 'queued' ? <Copywriting entry={entry} /> : null}
      {status ? <div className="px-1">{status}</div> : null}
    </article>
  );
}

function Copywriting({ entry }: { entry: DailyEntryDto }) {
  const t = useTranslations('daily.feed');
  if (entry.caption === null) return <p className="px-1 text-sm text-ink-muted">{t('captionPending')}</p>;
  return (
    <div className="flex flex-col gap-2 px-1">
      <p className="text-sm whitespace-pre-line">{entry.caption}</p>
      {entry.hashtags.length ? <p className="text-sm text-cyc-strong">{entry.hashtags.join(' ')}</p> : null}
      <div className="flex flex-wrap gap-2">
        <CopyButton text={entry.caption} label={t('copyCaption')} />
        {entry.hashtags.length ? <CopyButton text={entry.hashtags.join(' ')} label={t('copyHashtags')} /> : null}
      </div>
    </div>
  );
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const t = useTranslations('daily.feed');
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        });
      }}
      className="inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium ring-1 ring-line ring-inset hover:bg-backdrop"
    >
      {done ? <Check aria-hidden className="size-3.5" /> : <Copy aria-hidden className="size-3.5" />}
      {done ? t('copied') : label}
    </button>
  );
}

function DownloadButton({ assetId }: { assetId: string }) {
  const t = useTranslations('daily.feed');
  return (
    <button
      type="button"
      aria-label={t('download')}
      title={t('download')}
      onClick={async () => {
        window.location.href = await downloadUrlFor(assetId);
      }}
      className="absolute right-2 bottom-2 grid size-8 place-items-center rounded-full bg-surface/90 shadow-sm ring-1 ring-line hover:bg-surface"
    >
      <Download aria-hidden className="size-4" />
    </button>
  );
}
