'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';
import { PresetCategory, type AdminPresetDto, type SavePresetInput } from '@ellie/mod-prompt-library/contracts';
import { ApiError, Button, FormError, apiFetch, cn } from '@ellie/ui';
import { ADMIN_API } from '../contracts';

type Preset = AdminPresetDto & { usedBy: string[] };

/** Prompt library editor: list per category, edit panel saves a new version. */
export function AdminPresets() {
  const t = useTranslations('admin.prompts');
  const presets = useQuery({ queryKey: ['admin', 'presets'], queryFn: () => apiFetch<Preset[]>(`${ADMIN_API}/presets`) });
  const [category, setCategory] = useState<PresetCategory>('styles');
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const list = useMemo(() => (presets.data ?? []).filter((p) => p.category === category), [presets.data, category]);
  const selected = list.find((p) => p.key === selectedKey) ?? null;

  return (
    <div className="flex flex-col gap-6">
      <p className="text-ink-muted">{t('intro')}</p>
      <div className="flex flex-wrap gap-2">
        {PresetCategory.options.map((c) => (
          <button
            key={c}
            type="button"
            aria-pressed={c === category}
            onClick={() => {
              setCategory(c);
              setSelectedKey(null);
            }}
            className={cn('h-9 rounded-full px-3.5 text-sm font-medium ring-1', c === category ? 'bg-ink text-white ring-ink' : 'bg-surface ring-line')}
          >
            {c}
          </button>
        ))}
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,320px)_minmax(0,1fr)]">
        <ul className="flex flex-col gap-1">
          {list.map((p) => (
            <li key={p.key}>
              <button
                type="button"
                onClick={() => setSelectedKey(p.key)}
                className={cn('flex w-full flex-col rounded-[var(--radius-control)] px-3 py-2 text-left', p.key === selectedKey ? 'bg-cyc-soft' : 'hover:bg-surface')}
              >
                <span className="flex items-center justify-between gap-2 text-sm font-medium">
                  {p.label}
                  {!p.enabled ? <span className="rounded-full bg-line px-2 text-xs">{t('disabled')}</span> : null}
                </span>
                <span className="text-xs text-ink-muted">
                  {p.key} · {t('version', { version: p.version, count: p.versions })}
                </span>
              </button>
            </li>
          ))}
        </ul>
        {selected ? <PresetEditor key={`${selected.category}/${selected.key}/${selected.version}`} preset={selected} /> : <p className="text-sm text-ink-muted">{t('select')}</p>}
      </div>
    </div>
  );
}

function PresetEditor({ preset }: { preset: Preset }) {
  const t = useTranslations('admin.prompts');
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState({
    label: preset.label,
    promptFragment: preset.promptFragment,
    negativeFragment: preset.negativeFragment ?? '',
    enabled: preset.enabled,
  });
  const [status, setStatus] = useState<string | null>(null);
  useEffect(() => setStatus(null), [preset]);
  const save = useMutation({
    mutationFn: (input: SavePresetInput) =>
      apiFetch<AdminPresetDto>(`${ADMIN_API}/presets/${preset.category}/${preset.key}`, { method: 'PUT', json: input }),
    onSuccess: () => {
      setStatus(t('saved'));
      void queryClient.invalidateQueries({ queryKey: ['admin', 'presets'] });
      void queryClient.invalidateQueries({ queryKey: ['prompt-library'] });
    },
    onError: (e) => setStatus(e instanceof ApiError ? e.message : String(e)),
  });

  const area = (label: string, value: string, onChange: (v: string) => void) => (
    <label className="flex flex-col gap-1.5 text-sm">
      <span className="font-medium">{label}</span>
      <textarea value={value} rows={4} maxLength={1000} onChange={(e) => onChange(e.target.value)} className="rounded-[var(--radius-control)] px-3 py-2 ring-1 ring-line ring-inset focus:ring-2 focus:ring-cyc focus:outline-none" />
    </label>
  );

  return (
    <section className="flex flex-col gap-4 rounded-[var(--radius-panel)] bg-surface p-5 ring-1 ring-line">
      <header className="flex flex-col gap-1">
        <h2 className="font-display text-lg font-semibold">
          {preset.category}/{preset.key}
        </h2>
        {preset.usedBy.length ? <p className="text-xs text-ink-muted">{t('usedBy', { templates: preset.usedBy.join(', ') })}</p> : null}
      </header>
      <label className="flex flex-col gap-1.5 text-sm">
        <span className="font-medium">{t('label')}</span>
        <input value={draft.label} onChange={(e) => setDraft({ ...draft, label: e.target.value })} className="h-10 rounded-[var(--radius-control)] px-3 ring-1 ring-line ring-inset" />
      </label>
      {preset.category !== 'negative-prompts' ? area(t('prompt'), draft.promptFragment, (v) => setDraft({ ...draft, promptFragment: v })) : null}
      {area(t('negative'), draft.negativeFragment, (v) => setDraft({ ...draft, negativeFragment: v }))}
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={draft.enabled} onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })} className="size-4 accent-cyc" />
        {t('enabled')}
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          size="sm"
          disabled={save.isPending}
          onClick={() =>
            save.mutate({
              label: draft.label,
              promptFragment: draft.promptFragment,
              negativeFragment: draft.negativeFragment.trim() || null,
              enabled: draft.enabled,
            })
          }
        >
          {t('save')}
        </Button>
        {status === t('saved') ? <span role="status" className="text-sm text-cyc">{status}</span> : <FormError message={status} />}
      </div>
    </section>
  );
}
