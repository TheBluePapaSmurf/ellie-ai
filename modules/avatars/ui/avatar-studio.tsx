'use client';

import { useQuery } from '@tanstack/react-query';
import { AlertCircle, Loader2, RefreshCw, Sparkles, Trash2, UserRound } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { CREDITS_API, CREDITS_QUERY_KEY, type CreditBalanceDto } from '@ellie/mod-credits/contracts';
import { MODELS_API, type AiModelDto } from '@ellie/mod-models/contracts';
import { PROMPT_LIBRARY_API, type PromptLibraryDto } from '@ellie/mod-prompt-library/contracts';
import { ApiError, Button, FormError, TextField, apiFetch, cn } from '@ellie/ui';
import { REQUIRED_AVATAR_GROUPS, type AvatarAttributes, type AvatarDto } from '../contracts';
import { AvatarAttributesForm, useAvatarOptions } from './avatar-attributes-form';
import { SelfAvatarForm } from './self-avatar-form';
import { usePortraitCost } from './use-portrait-cost';
import { useAvatars, useCreateAvatar, useDeleteAvatar, useRegenerateAvatar } from './use-avatars';

const DEFAULTS: AvatarAttributes = {
  gender: 'gender-female',
  ageRange: 'age-25-34',
  skinTone: 'skin-medium',
  hairStyle: 'hair-long-wavy',
  hairColor: 'haircolor-dark-brown',
  outfit: 'outfit-casual',
};

type Mode = 'fictional' | 'self';

/**
 * Avatar Studio: a fictional person built from prompt-library options, or "Myself" from the user's
 * own photos. Either way Ellie makes an identity portrait that later images reuse.
 */
export function AvatarStudio() {
  const t = useTranslations('avatars.studio');
  const avatars = useAvatars();
  const [mode, setMode] = useState<Mode>('fictional');
  const library = useQuery({ queryKey: ['prompt-library'], queryFn: () => apiFetch<PromptLibraryDto>(PROMPT_LIBRARY_API), staleTime: 600_000 });
  const models = useQuery({ queryKey: ['models', 'image'], queryFn: () => apiFetch<AiModelDto[]>(`${MODELS_API}?capability=image`), staleTime: 600_000 });
  const credits = useQuery({ queryKey: CREDITS_QUERY_KEY, queryFn: () => apiFetch<CreditBalanceDto>(CREDITS_API) });
  const create = useCreateAvatar();

  const [name, setName] = useState('');
  const [attributes, setAttributes] = useState<AvatarAttributes>(DEFAULTS);
  const [modelKey, setModelKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const options = useAvatarOptions(library.data?.avatars);

  // Models that can use the portrait as an identity reference first: that's what keeps the face.
  const sortedModels = useMemo(
    () => [...(models.data ?? [])].sort((a, b) => Number(keepsFace(b)) - Number(keepsFace(a))),
    [models.data],
  );
  const identityModels = useMemo(() => sortedModels.filter(keepsFace), [sortedModels]);
  const self = avatars.data?.find((a) => a.kind === 'self');
  const model = sortedModels.find((m) => m.key === modelKey) ?? sortedModels[0];
  const quality = model?.qualityOptions[0];
  // Custom plan (pay per use): no credit limit; the API checks the monthly cap.
  const custom = credits.data?.funding === 'custom';
  const available = custom ? Number.POSITIVE_INFINITY : (credits.data?.available ?? 0);
  const cost = usePortraitCost(model?.key, credits.data !== undefined && !custom);

  async function submit() {
    setError(null);
    if (!REQUIRED_AVATAR_GROUPS.every((g) => attributes[g])) return setError(t('missing'));
    if (!model || !quality) return;
    if (cost > available) return setError(t('notEnoughCredits'));
    try {
      await create.mutateAsync({ name: name.trim() || t('namePlaceholder'), attributes, modelKey: model.key, quality: quality.key });
      setName('');
    } catch (e) {
      setError(e instanceof ApiError && e.code === 'PAYMENT_REQUIRED' && e.details?.reason !== 'monthly_cap' ? t('notEnoughCredits') : e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <div className="grid gap-10 lg:grid-cols-[minmax(0,480px)_minmax(0,1fr)] lg:gap-14">
      <div className="flex flex-col gap-7">
        <header className="flex flex-col gap-2">
          <h1 className="font-display text-[clamp(2rem,4vw,2.75rem)] leading-[1.05] font-semibold tracking-[-0.025em]">{t('title')}</h1>
          <p className="text-ink-muted">{t(mode === 'self' ? 'introSelf' : 'intro')}</p>
        </header>

        <ModeChoice mode={mode} onChange={setMode} hasSelf={Boolean(self)} />

        {mode === 'self' ? (
          <SelfAvatarForm key={self?.id ?? 'new'} existing={self} models={identityModels} options={options} available={available} />
        ) : (
          <>
            <TextField label={t('name')} placeholder={t('namePlaceholder')} maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />

            <AvatarAttributesForm attributes={attributes} onChange={setAttributes} options={options} />

            <label className="flex flex-col gap-1.5">
              <span className="text-sm font-medium">{t('model')}</span>
              <select
                value={model?.key ?? ''}
                onChange={(e) => setModelKey(e.target.value)}
                className="h-11 rounded-[var(--radius-control)] bg-surface px-3 ring-1 ring-line ring-inset focus:ring-2 focus:ring-cyc focus:outline-none"
              >
                {sortedModels.map((m) => (
                  <option key={m.key} value={m.key}>
                    {m.displayName}
                    {keepsFace(m) ? ` — ${t('keepsFace')}` : ''}
                  </option>
                ))}
              </select>
              <span className="text-sm text-ink-muted">{t('modelHint')}</span>
            </label>

            <div className="sticky bottom-4 z-10 flex flex-col gap-3 rounded-[var(--radius-panel)] bg-surface p-4 shadow-[0_16px_40px_-20px_rgba(27,29,42,0.35)] ring-1 ring-line">
              <FormError message={error} />
              <div className="flex items-center justify-between gap-4">
                <p className="text-sm text-ink-muted tabular-nums">{custom ? t('costCustom') : t('cost', { cost, available })}</p>
                <Button size="lg" disabled={create.isPending || !model} onClick={() => void submit()}>
                  {create.isPending ? t('creating') : t('create')}
                </Button>
              </div>
            </div>
          </>
        )}
      </div>

      <AvatarList defaultModel={model} />
    </div>
  );
}

const keepsFace = (m: AiModelDto) => m.referenceRoles.includes('AVATAR_IDENTITY_REFERENCE');

/** "Fictional character" or "Myself" (one per account: once made, it's where you update your photos). */
function ModeChoice({ mode, onChange, hasSelf }: { mode: Mode; onChange: (mode: Mode) => void; hasSelf: boolean }) {
  const t = useTranslations('avatars.studio.modes');
  const choices = [
    { value: 'fictional' as const, icon: Sparkles, title: t('fictional'), hint: t('fictionalHint') },
    { value: 'self' as const, icon: UserRound, title: hasSelf ? t('selfExisting') : t('self'), hint: hasSelf ? t('selfExistingHint') : t('selfHint') },
  ];
  return (
    <div role="radiogroup" aria-label={t('label')} className="grid gap-3 sm:grid-cols-2">
      {choices.map(({ value, icon: Icon, title, hint }) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={mode === value}
          onClick={() => onChange(value)}
          className={cn(
            'flex items-start gap-3 rounded-[var(--radius-panel)] p-4 text-left ring-1 transition-colors',
            mode === value ? 'bg-cyc-soft ring-2 ring-cyc' : 'bg-surface ring-line hover:ring-ink-muted/50',
          )}
        >
          <Icon aria-hidden className="mt-0.5 size-5 shrink-0 text-cyc" />
          <span className="flex flex-col gap-0.5">
            <span className="font-semibold">{title}</span>
            <span className="text-sm text-ink-muted">{hint}</span>
          </span>
        </button>
      ))}
    </div>
  );
}

function AvatarList({ defaultModel }: { defaultModel: AiModelDto | undefined }) {
  const t = useTranslations('avatars.list');
  const avatars = useAvatars();
  return (
    <section aria-labelledby="avatar-list" className="flex flex-col gap-5 lg:sticky lg:top-24 lg:self-start">
      <h2 id="avatar-list" className="font-display text-xl font-semibold">
        {t('title')}
      </h2>
      {avatars.data?.length === 0 ? <p className="text-sm text-ink-muted">{t('empty')}</p> : null}
      <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3">
        {avatars.data?.map((avatar) => (
          <li key={avatar.id}>
            <AvatarCard avatar={avatar} defaultModel={defaultModel} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function AvatarCard({ avatar, defaultModel }: { avatar: AvatarDto; defaultModel: AiModelDto | undefined }) {
  const t = useTranslations('avatars.list');
  const regenerate = useRegenerateAvatar();
  const remove = useDeleteAvatar();
  const [confirming, setConfirming] = useState(false);
  const busy = avatar.status === 'generating';

  return (
    <figure className="flex flex-col gap-2">
      <div className="relative grid aspect-[3/4] place-items-center overflow-hidden rounded-[var(--radius-panel)] bg-surface ring-1 ring-line">
        {avatar.portraitUrl ? <img src={avatar.portraitUrl} alt={avatar.name} className={cn('size-full object-cover', busy && 'opacity-40')} /> : null}
        {avatar.kind === 'self' ? (
          <span className="absolute top-2 left-2 rounded-full bg-cyc px-2 py-0.5 text-xs font-semibold text-white">{t('you')}</span>
        ) : null}
        {busy ? (
          <span className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-center text-xs text-ink-muted">
            <Loader2 aria-hidden className="size-5 animate-spin text-cyc" />
            {t('generating')}
          </span>
        ) : null}
        {avatar.status === 'failed' ? (
          <span className="flex flex-col items-center gap-2 p-3 text-center text-xs text-danger">
            <AlertCircle aria-hidden className="size-5" />
            {t('failed')}
          </span>
        ) : null}
      </div>
      <figcaption className="flex items-center justify-between gap-1">
        <span className="truncate font-medium">{avatar.name}</span>
        <span className="flex shrink-0">
          <button
            type="button"
            title={t('regenerate')}
            aria-label={t('regenerate')}
            disabled={busy || !defaultModel || regenerate.isPending}
            onClick={() => defaultModel && regenerate.mutate({ id: avatar.id, modelKey: defaultModel.key, quality: defaultModel.qualityOptions[0]!.key })}
            className="grid size-8 place-items-center rounded-md text-ink-muted hover:bg-backdrop hover:text-ink disabled:opacity-40"
          >
            <RefreshCw aria-hidden className="size-4" />
          </button>
          <button
            type="button"
            title={t('delete')}
            aria-label={t('delete')}
            onClick={() => setConfirming(true)}
            className="grid size-8 place-items-center rounded-md text-ink-muted hover:bg-backdrop hover:text-danger"
          >
            <Trash2 aria-hidden className="size-4" />
          </button>
        </span>
      </figcaption>
      {confirming ? (
        <div className="flex flex-col gap-2 rounded-[var(--radius-control)] bg-surface p-2 text-xs ring-1 ring-line">
          <span className="text-ink-muted">{t(avatar.kind === 'self' ? 'deleteHintSelf' : 'deleteHint')}</span>
          <span className="flex gap-2">
            <Button size="sm" variant="secondary" onClick={() => setConfirming(false)}>
              {t('cancel')}
            </Button>
            <Button size="sm" className="bg-danger hover:bg-danger/90" disabled={remove.isPending} onClick={() => remove.mutate(avatar.id)}>
              {t('confirmDelete')}
            </Button>
          </span>
        </div>
      ) : null}
    </figure>
  );
}
