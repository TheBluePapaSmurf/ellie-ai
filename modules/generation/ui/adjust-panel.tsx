'use client';

import { Loader2, Mic, RefreshCw, Square, Wand2, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, FormError, cn } from '@ellie/ui';
import { MAX_REVISION_INSTRUCTION } from '@ellie/mod-prompt-engine/contracts';
import { FREE_REVISIONS_PER_IMAGE, type CreateRevisionInput, type GenerationItemDto, type GenerationJobDto, type GenerationVersionDto } from '../contracts';
import { useSubmitErrorMessage } from './settings-form';
import { useModels, useReviseItem } from './use-generation';
import { useVoiceInput } from './use-voice-input';

/** What an image cell shows: the original or one of its versions. */
export type ShownImage = Pick<GenerationVersionDto, 'id' | 'status' | 'error' | 'image'>;

/** The version to show by default: the newest one (also while it is being made), else the original. */
export function newestVersion(item: GenerationItemDto): ShownImage {
  return item.versions.at(-1) ?? item;
}

export function findShown(item: GenerationItemDto, id: string | null): ShownImage {
  if (!id) return newestVersion(item);
  return id === item.id ? item : (item.versions.find((v) => v.id === id) ?? newestVersion(item));
}

/**
 * "Adjust this image": say or type what should change (the model edits the image and keeps the
 * rest), or regenerate it with the same settings. Free, FREE_REVISIONS_PER_IMAGE per image.
 */
export function AdjustPanel({ job, item, source, onClose, onStarted }: {
  job: GenerationJobDto;
  item: GenerationItemDto;
  /** The version being adjusted (the shown one). */
  source: ShownImage;
  onClose: () => void;
  onStarted?: () => void;
}) {
  const t = useTranslations('generation.adjust');
  const models = useModels();
  const revise = useReviseItem(job.id);
  const toMessage = useSubmitErrorMessage();
  const [instruction, setInstruction] = useState('');
  const [isMe, setIsMe] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const voice = useVoiceInput((spoken) =>
    setInstruction((current) => (current.trim() ? `${current.trimEnd()} ${spoken}` : spoken).slice(0, MAX_REVISION_INSTRUCTION)),
  );

  const canEdit = models.data?.find((m) => m.key === job.modelKey)?.capabilities.includes('editing') ?? true;
  const left = item.revisionsLeft;
  const busy = item.versions.some((v) => !['succeeded', 'failed', 'cancelled'].includes(v.status));
  const ready = source.status === 'succeeded' && Boolean(source.image);
  const blocked = left === 0 || busy || !ready || revise.isPending || (job.needsSelfConsent && !isMe);

  const run = async (mode: 'regenerate' | 'adjust') => {
    setError(null);
    if (mode === 'adjust' && !instruction.trim()) return setError(t('describeChange'));
    try {
      const consent = job.needsSelfConsent ? { selfConsent: true as const } : {};
      const input: CreateRevisionInput =
        mode === 'adjust' ? { mode: 'adjust', instruction: instruction.trim(), ...consent } : { mode: 'regenerate', ...consent };
      await revise.mutateAsync({ itemId: source.id, input });
      setInstruction('');
      onStarted?.();
    } catch (e) {
      setError(toMessage(e));
    }
  };

  return (
    <div role="group" aria-label={t('title')} className="flex w-full flex-col gap-3 rounded-[var(--radius-panel)] bg-surface p-3 ring-1 ring-line">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-sm font-semibold">{t('title')}</p>
          <p className="text-xs text-ink-muted tabular-nums">
            {left > 0 ? t('freeLeft', { left, total: FREE_REVISIONS_PER_IMAGE }) : t('noneLeft', { total: FREE_REVISIONS_PER_IMAGE })}
          </p>
        </div>
        <button type="button" onClick={onClose} aria-label={t('close')} className="grid size-8 place-items-center rounded-full text-ink-muted hover:text-ink">
          <X aria-hidden className="size-4" />
        </button>
      </div>

      {left > 0 ? (
        <>
          {canEdit ? (
            <div className="flex items-end gap-2">
              <label className="sr-only" htmlFor={`adjust-${item.id}`}>
                {t('instructionLabel')}
              </label>
              <textarea
                id={`adjust-${item.id}`}
                rows={2}
                maxLength={MAX_REVISION_INSTRUCTION}
                value={instruction}
                placeholder={t('placeholder')}
                onChange={(e) => setInstruction(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault();
                    if (!blocked) void run('adjust');
                  }
                }}
                className="min-h-14 flex-1 resize-none rounded-[var(--radius-control)] bg-backdrop p-2 text-sm leading-relaxed ring-1 ring-line placeholder:text-ink-muted focus:ring-2 focus:ring-cyc focus:outline-none"
              />
              {voice.supported ? (
                <button
                  type="button"
                  onClick={() => (voice.state === 'recording' ? voice.stop() : void voice.start())}
                  disabled={voice.state === 'transcribing'}
                  aria-label={voice.state === 'recording' ? t('voiceStop') : t('voiceStart')}
                  title={voice.state === 'recording' ? t('voiceStop') : t('voiceStart')}
                  className={cn(
                    'grid size-10 shrink-0 place-items-center rounded-full ring-1 transition-colors',
                    voice.state === 'recording' ? 'bg-danger text-white ring-danger' : 'text-ink-muted ring-line hover:text-ink',
                  )}
                >
                  {voice.state === 'transcribing' ? (
                    <Loader2 aria-hidden className="size-4 animate-spin" />
                  ) : voice.state === 'recording' ? (
                    <Square aria-hidden className="size-3.5 fill-current" />
                  ) : (
                    <Mic aria-hidden className="size-4" />
                  )}
                </button>
              ) : null}
            </div>
          ) : (
            <p className="text-xs text-ink-muted">{t('regenerateOnly')}</p>
          )}
          {voice.error ? <FormError message={t(voice.error === 'denied' ? 'voiceDenied' : 'voiceFailed')} /> : null}
          {job.needsSelfConsent ? (
            <label className="flex items-start gap-2 text-xs">
              <input type="checkbox" checked={isMe} onChange={(e) => setIsMe(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-[var(--color-cyc)]" />
              <span className="font-semibold">{t('selfConfirm')}</span>
            </label>
          ) : null}
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" size="sm" disabled={blocked} onClick={() => void run('regenerate')} title={t('regenerateHint')}>
              <RefreshCw aria-hidden className="size-4" />
              {t('regenerate')}
            </Button>
            {canEdit ? (
              <Button size="sm" disabled={blocked || !instruction.trim()} onClick={() => void run('adjust')}>
                {revise.isPending ? <Loader2 aria-hidden className="size-4 animate-spin" /> : <Wand2 aria-hidden className="size-4" />}
                {t('apply')}
              </Button>
            ) : null}
          </div>
          {busy ? <p role="status" className="text-xs text-ink-muted">{t('busy')}</p> : null}
        </>
      ) : null}
      <FormError message={error} />
    </div>
  );
}

/** "Original · 2 · 3 · 4": pick which version of an image is shown. */
export function VersionSwitcher({ item, shownId, onShow }: { item: GenerationItemDto; shownId: string; onShow: (id: string) => void }) {
  const t = useTranslations('generation.adjust');
  if (item.versions.length === 0) return null;
  const all = [{ id: item.id, label: t('original'), status: item.status }, ...item.versions.map((v, i) => ({ id: v.id, label: String(i + 2), status: v.status }))];
  return (
    <div role="tablist" aria-label={t('versions')} className="flex flex-wrap justify-center gap-1">
      {all.map((v) => (
        <button
          key={v.id}
          type="button"
          role="tab"
          aria-selected={v.id === shownId}
          onClick={() => onShow(v.id)}
          className={cn(
            'h-7 min-w-7 rounded-full px-2 text-xs font-semibold tabular-nums ring-1 transition-colors',
            v.id === shownId ? 'bg-ink text-surface ring-ink' : 'text-ink-muted ring-line hover:text-ink',
            v.status === 'failed' && 'line-through',
          )}
        >
          {v.label}
        </button>
      ))}
    </div>
  );
}
