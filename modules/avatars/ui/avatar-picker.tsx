'use client';

import { Check, UserRound } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { cn } from '@ellie/ui';
import { useAvatars } from './use-avatars';

/** Avatar choice for "person with product" in the Studio. `null` = any person. Your own avatar comes first. */
export function AvatarPicker({ value, onChange }: { value: string | null; onChange: (avatarId: string | null, isSelf?: boolean) => void }) {
  const t = useTranslations('avatars.picker');
  const avatars = useAvatars();
  const ready = (avatars.data ?? []).filter((a) => a.status !== 'failed' && (a.portraitUrl || a.status === 'generating'));

  return (
    <div className="flex flex-col gap-2">
      <div role="radiogroup" aria-label={t('label')} className="grid grid-cols-3 gap-3 sm:grid-cols-4">
        <Choice selected={value === null} onSelect={() => onChange(null)} label={t('none')}>
          <UserRound aria-hidden className="size-8 text-ink-muted" />
        </Choice>
        {ready.map((avatar) => (
          <Choice
            key={avatar.id}
            selected={value === avatar.id}
            disabled={!avatar.portraitUrl}
            onSelect={() => onChange(avatar.id, avatar.kind === 'self')}
            label={avatar.portraitUrl ? avatar.name : t('notReady')}
            badge={avatar.kind === 'self' ? t('you') : undefined}
          >
            {avatar.portraitUrl ? <img src={avatar.portraitUrl} alt="" className="size-full object-cover" /> : null}
          </Choice>
        ))}
      </div>
      <p className="text-sm text-ink-muted">
        {value === null ? `${t('noneHint')} ` : ''}
        <Link href="/studio/avatar" className="font-medium text-cyc hover:underline">
          {t('manage')}
        </Link>
      </p>
    </div>
  );
}

function Choice(props: { selected: boolean; disabled?: boolean; onSelect: () => void; label: string; badge?: string; children: React.ReactNode }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={props.selected}
      disabled={props.disabled}
      onClick={props.onSelect}
      className={cn(
        'relative flex flex-col gap-1.5 rounded-[var(--radius-control)] p-1.5 text-left ring-1 transition-colors disabled:opacity-50',
        props.selected ? 'bg-cyc-soft ring-2 ring-cyc' : 'ring-line hover:ring-ink-muted/50',
      )}
    >
      <span className="relative grid aspect-[3/4] place-items-center overflow-hidden rounded-md bg-backdrop">
        {props.children}
        {props.badge ? (
          <span className="absolute bottom-1.5 left-1.5 rounded-full bg-cyc px-1.5 py-0.5 text-[0.6875rem] font-semibold text-white">{props.badge}</span>
        ) : null}
      </span>
      <span className="truncate px-0.5 text-sm font-medium">{props.label}</span>
      {props.selected ? <Check aria-hidden className="absolute top-3 right-3 size-5 rounded-full bg-cyc p-0.5 text-white" /> : null}
    </button>
  );
}
