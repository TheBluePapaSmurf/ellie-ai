'use client';

import { Check, ShieldCheck, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import type { AiModelDto } from '@ellie/mod-models/contracts';
import {
  ApiError,
  Button,
  FormError,
  PhotoGrid,
  TextAreaField,
  TextField,
  usePhotoUploads,
  type PhotoSlot,
  type PhotoUploadConfig,
} from '@ellie/ui';
import {
  ALLOWED_PHOTO_TYPES,
  CreateSelfAvatarInput,
  GOOD_SELF_PHOTO_SIDE,
  MAX_PHOTO_BYTES,
  MAX_SELF_PHOTOS,
  MIN_SELF_PHOTOS,
  MIN_SELF_PHOTO_SIDE,
  RECOMMENDED_SELF_PHOTOS,
  SELF_AVATAR_GROUPS,
  type AvatarAttributes,
  type AvatarDto,
} from '../contracts';
import { AvatarGroupField, type AvatarOptions } from './avatar-attributes-form';
import { requestAvatarUpload, useCreateSelfAvatar, useUpdateSelfAvatar } from './use-avatars';
import { usePortraitCost } from './use-portrait-cost';

const PHOTO_UPLOADS: PhotoUploadConfig = {
  max: MAX_SELF_PHOTOS,
  allowedTypes: ALLOWED_PHOTO_TYPES,
  maxBytes: MAX_PHOTO_BYTES,
  requestTicket: requestAvatarUpload,
};

type Field = 'name' | 'attributes' | 'notes' | 'photos' | 'consent';

/**
 * "Myself": the user's own avatar from their own photos. Creating it (or saving new photos) needs the
 * confirmation that the photos show them and only them; the portrait is generated from the photos.
 */
export function SelfAvatarForm({
  existing,
  models,
  options,
  available,
}: {
  /** The saved self avatar, when updating it. */
  existing: AvatarDto | undefined;
  /** Only models that can use photos as identity reference. */
  models: AiModelDto[];
  options: AvatarOptions;
  available: number;
}) {
  const t = useTranslations('avatars.self');
  const tp = useTranslations('avatars.self.photos');
  const create = useCreateSelfAvatar();
  const update = useUpdateSelfAvatar();
  const saving = create.isPending || update.isPending;

  // Keyed on the photo ids: the list refetches while a portrait is made and must not reset the grid.
  const photoIds = existing?.photos?.map((p) => p.id).join(',');
  const initialPhotos = useMemo(
    () => existing?.photos?.map((p) => ({ id: p.id, previewUrl: p.thumbUrl, width: p.width, height: p.height })),
    [photoIds],
  );
  const photos = usePhotoUploads(initialPhotos, PHOTO_UPLOADS);
  const [name, setName] = useState(existing?.name ?? '');
  const [attributes, setAttributes] = useState<AvatarAttributes>(existing?.attributes ?? {});
  const [notes, setNotes] = useState(existing?.notes ?? '');
  const [consent, setConsent] = useState(false);
  const [modelKey, setModelKey] = useState<string | null>(null);
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [started, setStarted] = useState(false);

  const model = models.find((m) => m.key === modelKey) ?? models[0];
  const quality = model?.qualityOptions[0];
  const cost = usePortraitCost(model?.key, available !== Number.POSITIVE_INFINITY);
  const count = photos.slots.length;

  const warning = (slot: PhotoSlot): string | null => {
    if (!slot.width || !slot.height) return null;
    const side = Math.min(slot.width, slot.height);
    if (side < MIN_SELF_PHOTO_SIDE) return tp('tooSmall');
    return side < GOOD_SELF_PHOTO_SIDE ? tp('small') : null;
  };
  const tooSmall = photos.slots.some((s) => s.width && s.height && Math.min(s.width, s.height) < MIN_SELF_PHOTO_SIDE);

  async function submit() {
    setFormError(null);
    setStarted(false);
    if (photos.isUploading) return setFormError(t('waitForUploads'));
    if (tooSmall) return setFormError(t('removeSmall', { side: MIN_SELF_PHOTO_SIDE }));
    if (!model || !quality) return setFormError(t('noModel'));
    const parsed = CreateSelfAvatarInput.safeParse({
      name,
      attributes: Object.fromEntries(SELF_AVATAR_GROUPS.flatMap((g) => (attributes[g] ? [[g, attributes[g]]] : []))),
      notes: notes.trim() || undefined,
      photos: photos.toRefs(),
      consent,
      modelKey: model.key,
      quality: quality.key,
    });
    if (!parsed.success) {
      const next: Partial<Record<Field, string>> = {};
      for (const issue of parsed.error.issues) {
        const field = issue.path[0] as Field;
        next[field] ??= field === 'attributes' ? t('missing') : issue.message;
      }
      return setErrors(next);
    }
    setErrors({});
    if (cost > available) return setFormError(t('notEnoughCredits'));
    try {
      if (existing) await update.mutateAsync({ id: existing.id, ...parsed.data });
      else await create.mutateAsync(parsed.data);
      setConsent(false);
      setStarted(true);
    } catch (e) {
      setFormError(e instanceof ApiError && e.code === 'PAYMENT_REQUIRED' && e.details?.reason !== 'monthly_cap' ? t('notEnoughCredits') : e instanceof Error ? e.message : String(e));
    }
  }

  const recommended = t('counter', { count, min: MIN_SELF_PHOTOS, max: MAX_SELF_PHOTOS, bestMin: RECOMMENDED_SELF_PHOTOS.min, bestMax: RECOMMENDED_SELF_PHOTOS.max });

  return (
    <div className="flex flex-col gap-7">
      <section className="flex flex-col gap-4">
        <h2 className="font-display text-lg font-semibold">{t('step1')}</h2>
        <PhotoTips />
        <PhotoGrid
          photos={photos}
          t={tp}
          hint={
            <span className={count >= RECOMMENDED_SELF_PHOTOS.min ? 'text-cyc' : undefined} aria-live="polite">
              {recommended}
            </span>
          }
          emptySlots={Math.max(1, MIN_SELF_PHOTOS - count)}
          slotWarning={warning}
        />
        {errors.photos ? <p className="-mt-2 text-sm text-danger">{errors.photos}</p> : null}
      </section>

      <section className="flex flex-col gap-4">
        <h2 className="font-display text-lg font-semibold">{t('step2')}</h2>
        <TextField label={t('name')} placeholder={t('namePlaceholder')} hint={t('nameHint')} maxLength={40} value={name} onChange={(e) => setName(e.target.value)} error={errors.name} />
        <div className="grid gap-4 sm:grid-cols-2">
          {SELF_AVATAR_GROUPS.map((group) => (
            <AvatarGroupField key={group} group={group} attributes={attributes} onChange={setAttributes} options={options} />
          ))}
        </div>
        {errors.attributes ? <p className="-mt-2 text-sm text-danger">{errors.attributes}</p> : null}
        <TextAreaField
          label={t('notes')}
          labelNote={t('optional')}
          hint={t('notesHint')}
          placeholder={t('notesPlaceholder')}
          maxLength={200}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          error={errors.notes}
        />
      </section>

      <section className="flex flex-col gap-4">
        <h2 className="font-display text-lg font-semibold">{t('step3')}</h2>
        <label className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">{t('model')}</span>
          <select
            value={model?.key ?? ''}
            onChange={(e) => setModelKey(e.target.value)}
            disabled={models.length === 0}
            className="h-11 rounded-[var(--radius-control)] bg-surface px-3 ring-1 ring-line ring-inset focus:ring-2 focus:ring-cyc focus:outline-none"
          >
            {models.map((m) => (
              <option key={m.key} value={m.key}>
                {m.displayName}
              </option>
            ))}
          </select>
          <span className="text-sm text-ink-muted">{models.length === 0 ? t('noModel') : t('modelHint')}</span>
        </label>

        <label className="flex items-start gap-3 rounded-[var(--radius-panel)] bg-surface p-4 ring-1 ring-line">
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-1 size-4 shrink-0 accent-[var(--color-cyc)]" />
          <span className="flex flex-col gap-1 text-sm">
            <span className="flex items-center gap-1.5 font-semibold">
              <ShieldCheck aria-hidden className="size-4 text-cyc" />
              {t('consentTitle')}
            </span>
            <span>{t('consent')}</span>
          </span>
        </label>
        {errors.consent ? <p className="-mt-2 text-sm text-danger">{errors.consent}</p> : null}
      </section>

      <div className="sticky bottom-4 z-10 flex flex-col gap-3 rounded-[var(--radius-panel)] bg-surface p-4 shadow-[0_16px_40px_-20px_rgba(27,29,42,0.35)] ring-1 ring-line">
        <FormError message={formError} />
        {started ? (
          <p role="status" className="text-sm text-cyc">
            {t('started')}
          </p>
        ) : null}
        <div className="flex items-center justify-between gap-4">
          <p className="text-sm text-ink-muted tabular-nums">
            {available === Number.POSITIVE_INFINITY ? t('costCustom') : t('cost', { cost, available })}
          </p>
          <Button size="lg" disabled={saving || !model || !consent || photos.isUploading} onClick={() => void submit()}>
            {saving ? t('saving') : existing ? t('update') : t('create')}
          </Button>
        </div>
      </div>
    </div>
  );
}

/** What makes good photos for a likeness, and what to avoid. */
function PhotoTips() {
  const t = useTranslations('avatars.self.tips');
  const dos = ['many', 'sharp', 'angles', 'framing', 'expressions'] as const;
  const donts = ['sunglasses', 'filters', 'others', 'old'] as const;
  return (
    <div className="grid gap-4 rounded-[var(--radius-panel)] bg-surface p-4 text-sm ring-1 ring-line sm:grid-cols-2">
      <ul className="flex flex-col gap-1.5">
        {dos.map((key) => (
          <li key={key} className="flex gap-2">
            <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-cyc" />
            {t(key)}
          </li>
        ))}
      </ul>
      <ul className="flex flex-col gap-1.5">
        {donts.map((key) => (
          <li key={key} className="flex gap-2">
            <X aria-hidden className="mt-0.5 size-4 shrink-0 text-danger" />
            {t(key)}
          </li>
        ))}
      </ul>
    </div>
  );
}
