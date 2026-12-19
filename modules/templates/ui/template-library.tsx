'use client';

import { Plus, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Button } from '@ellie/ui';
import { CUSTOM_TEMPLATE_LIMITS, type CustomTemplateDto } from '../contracts';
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

function TemplateCard({ template }: { template: CustomTemplateDto }) {
  const t = useTranslations('templates.library');
  const linked = Object.keys(template.scene).length;
  return (
    <article className="flex h-full flex-col gap-4 rounded-[var(--radius-panel)] bg-surface p-5 ring-1 ring-line">
      <div className="flex items-start gap-3">
        <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-[var(--radius-control)] bg-cyc-soft text-cyc">
          <Sparkles className="size-5" />
        </span>
        <div className="flex min-w-0 flex-col">
          <h2 className="truncate font-display text-lg leading-tight font-semibold">{template.name}</h2>
          {template.description ? <p className="truncate text-sm text-ink-muted">{template.description}</p> : null}
        </div>
      </div>
      <p className="line-clamp-4 text-sm leading-relaxed whitespace-pre-line text-ink-muted">{template.positivePrompt}</p>
      <ul className="mt-auto flex flex-wrap gap-1.5 text-xs font-medium text-ink-muted">
        {[
          template.person ? t('withPerson') : t('productOnly'),
          t('linked', { count: linked }),
          template.productIds ? t('someProducts', { count: template.productIds.length }) : t('allProducts'),
          template.aspectRatio,
        ].map((chip) => (
          <li key={chip} className="rounded-full bg-backdrop px-2.5 py-0.5">
            {chip}
          </li>
        ))}
      </ul>
      <div className="flex gap-2">
        <Button asChild variant="secondary" size="sm">
          <Link href={`/templates/${template.id}`}>{t('edit')}</Link>
        </Button>
        <Button asChild variant="ghost" size="sm">
          <Link href={`/studio/image?template=${template.templateId}`}>{t('useInStudio')}</Link>
        </Button>
      </div>
    </article>
  );
}
