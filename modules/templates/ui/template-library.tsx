'use client';

import { GalleryHorizontalEnd, Image as ImageIcon, Plus } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Button } from '@ellie/ui';
import { CUSTOM_TEMPLATE_LIMITS, commercialEvent, eventWindow, formatEventDay, localToday, postDay, type CustomTemplateDto } from '../contracts';
import { useCustomTemplates } from './use-custom-templates';

/** "My templates": the user's own master prompts, newest first. */
export function TemplateLibrary() {
  const t = useTranslations('templates.library');
  const list = useCustomTemplates();
  const templates = list.data ?? [];
  const full = templates.length >= CUSTOM_TEMPLATE_LIMITS.perUser;

  return (
    <div className="flex flex-col gap-10">
      <header className="flex flex-wrap items-end justify-between gap-6">
        <div className="flex max-w-xl flex-col gap-2">
          <h1 className="font-display text-[clamp(2rem,4vw,3rem)] leading-[1.05] font-semibold tracking-[-0.025em]">{t('title')}</h1>
          <p className="text-ink-muted">{t('intro')}</p>
        </div>
        {full ? (
          <p className="text-sm text-ink-muted">{t('limit', { max: CUSTOM_TEMPLATE_LIMITS.perUser })}</p>
        ) : (
          <Button asChild>
            <Link href="/templates/new">
              <Plus aria-hidden className="size-4" />
              {t('new')}
            </Link>
          </Button>
        )}
      </header>

      {list.isPending ? <p className="text-ink-muted">{t('loading')}</p> : null}
      {list.isError ? (
        <p role="alert" className="text-danger">
          {t('error')}
        </p>
      ) : null}

      {list.isSuccess && templates.length === 0 ? (
        <div className="flex flex-col items-start gap-3 rounded-[var(--radius-panel)] border border-dashed border-ink-muted/40 p-10">
          <h2 className="font-display text-xl font-semibold">{t('emptyTitle')}</h2>
          {/* "{product}" is shown literally here: it is what the user types in a prompt. */}
          <p className="max-w-md text-ink-muted">{t('emptyBody', { product: '{product}' })}</p>
          <Button asChild className="mt-2">
            <Link href="/templates/new">{t('new')}</Link>
          </Button>
        </div>
      ) : null}

      {templates.length > 0 ? (
        <ul className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
          {templates.map((template) => (
            <li key={template.id}>
              <TemplateCard template={template} />
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** One chip per event, and when the template is in Daily Drops ("now" or "from 26 Oct"). */
function eventChips(template: CustomTemplateDto, t: ReturnType<typeof useTranslations<'templates.library'>>): string[] {
  if (template.events.length === 0) return [];
  const names = template.events.flatMap((key) => {
    const event = commercialEvent(key);
    return event ? [`${event.emoji} ${event.name}`] : [];
  });
  const window = eventWindow(template.events, template.eventLeadDays, postDay());
  const status = window ? (window.active ? t('inSeason') : t('restsUntil', { from: formatEventDay(window.from, localToday()) })) : null;
  return status ? [...names, status] : names;
}

function TemplateCard({ template }: { template: CustomTemplateDto }) {
  const t = useTranslations('templates.library');
  const carousel = template.format === 'carousel';
  const preview = carousel ? template.slides[0]?.prompt || template.positivePrompt : template.positivePrompt;
  const chips = [
    carousel ? t('carousel', { count: template.slides.length }) : t('image'),
    template.productIds.length > 0 ? t('someProducts', { count: template.productIds.length }) : t('noProducts'),
    ...(template.copy.mode === 'fixed' ? [t('fixedCopy')] : []),
    ...eventChips(template, t),
  ];
  return (
    <article className="relative flex h-full flex-col gap-3 rounded-[var(--radius-panel)] bg-surface p-5 ring-1 ring-line transition-shadow focus-within:ring-2 focus-within:ring-cyc hover:ring-ink-muted/40">
      <div className="flex items-start gap-3">
        <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-[var(--radius-control)] bg-cyc-soft text-cyc">
          {carousel ? <GalleryHorizontalEnd className="size-5" /> : <ImageIcon className="size-5" />}
        </span>
        <h2 className="min-w-0 flex-1 font-display text-lg leading-tight font-semibold">
          {/* The whole card opens the template. */}
          <Link href={`/templates/${template.id}`} className="after:absolute after:inset-0 focus:outline-none">
            {template.name}
          </Link>
        </h2>
      </div>
      <p className="line-clamp-3 text-sm leading-relaxed text-ink-muted">{preview}</p>
      <ul className="mt-auto flex flex-wrap gap-1.5 pt-1 text-xs font-medium text-ink-muted">
        {chips.map((chip) => (
          <li key={chip} className="rounded-full bg-backdrop px-2.5 py-0.5">
            {chip}
          </li>
        ))}
      </ul>
      {!carousel ? (
        <Button asChild variant="ghost" size="sm" className="relative z-10 self-start">
          <Link href={`/studio/image?template=${template.templateId}`}>{t('useInStudio')}</Link>
        </Button>
      ) : null}
    </article>
  );
}
