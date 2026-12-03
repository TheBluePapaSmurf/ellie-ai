'use client';

import { ChevronDown, CircleSlash, Shuffle } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo } from 'react';
import { AvatarOptionData, type PresetDto } from '@ellie/mod-prompt-library/contracts';
import { Button, MultiPickerField, PickerField, type PickerOption } from '@ellie/ui';
import { MAX_MULTI_OPTIONS, MULTI_AVATAR_GROUPS, REQUIRED_AVATAR_GROUPS, type AvatarAttributes, type AvatarGroup } from '../contracts';

/** How the groups are laid out in the Studio. */
const SECTIONS: { key: string; groups: AvatarGroup[]; open: boolean }[] = [
  { key: 'basics', groups: ['gender', 'ageRange', 'ethnicity', 'skinTone'], open: true },
  { key: 'hair', groups: ['hairStyle', 'hairColor'], open: true },
  { key: 'face', groups: ['headShape', 'eyeShape', 'eyeColor', 'features', 'facialHair', 'distinctiveFeatures', 'neck'], open: false },
  { key: 'body', groups: ['height', 'bodyType'], open: false },
  { key: 'style', groups: ['outfit', 'accessories'], open: false },
];

interface Option {
  key: string;
  label: string;
  previewUrl: string | null;
  genders?: string[];
  gender?: string;
}

/** The avatar library presets per group, with the gender each one suits. */
export function useAvatarOptions(presets: readonly PresetDto[] | undefined) {
  return useMemo(() => {
    const byGroup = new Map<AvatarGroup, Option[]>();
    for (const preset of presets ?? []) {
      const data = AvatarOptionData.safeParse(preset.data);
      if (!data.success) continue;
      const list = byGroup.get(data.data.group) ?? [];
      list.push({ key: preset.key, label: preset.label, previewUrl: preset.previewUrl, genders: data.data.genders, gender: data.data.gender });
      byGroup.set(data.data.group, list);
    }
    return byGroup;
  }, [presets]);
}

export type AvatarOptions = ReturnType<typeof useAvatarOptions>;

const keysOf = (value: string | string[] | undefined): string[] => (value === undefined ? [] : Array.isArray(value) ? value : [value]);

/** The chosen gender ('female' / 'male'), read from the gender option's data. */
export function genderOf(attributes: AvatarAttributes, options: AvatarOptions): string | undefined {
  const key = keysOf(attributes.gender)[0];
  return options.get('gender')?.find((o) => o.key === key)?.gender;
}

const suits = (option: Option, gender: string | undefined) => !gender || !option.genders || option.genders.includes(gender);

/** Removes choices that don't suit the (new) gender, e.g. a beard after switching to female. */
export function withGender(attributes: AvatarAttributes, options: AvatarOptions): AvatarAttributes {
  const gender = genderOf(attributes, options);
  const next: AvatarAttributes = { ...attributes };
  for (const [group, value] of Object.entries(attributes) as [AvatarGroup, string | string[] | undefined][]) {
    const groupOptions = options.get(group) ?? [];
    const ok = (key: string) => groupOptions.some((o) => o.key === key && suits(o, gender));
    if (Array.isArray(value)) next[group] = value.filter(ok);
    else if (value && !ok(value)) next[group] = undefined;
  }
  return next;
}

/** A random, sensible person: every main group filled, a few extras. */
export function randomAttributes(options: AvatarOptions): AvatarAttributes {
  const pick = (group: AvatarGroup, gender?: string) => {
    const list = (options.get(group) ?? []).filter((o) => suits(o, gender));
    return list[Math.floor(Math.random() * list.length)]?.key;
  };
  const gender = pick('gender');
  const g = options.get('gender')?.find((o) => o.key === gender)?.gender;
  const attributes: AvatarAttributes = { gender };
  for (const group of ['ageRange', 'ethnicity', 'skinTone', 'hairStyle', 'hairColor', 'eyeColor', 'bodyType', 'outfit'] as const) attributes[group] = pick(group, g);
  if (g === 'male' && Math.random() < 0.5) attributes.facialHair = pick('facialHair', g);
  return attributes;
}

/** One attribute group as a field with a pop-up of example tiles (nothing when no option suits the gender). */
export function AvatarGroupField({
  group,
  attributes,
  onChange,
  options,
}: {
  group: AvatarGroup;
  attributes: AvatarAttributes;
  onChange: (next: AvatarAttributes) => void;
  options: AvatarOptions;
}) {
  const t = useTranslations('avatars.studio');
  const gender = genderOf(attributes, options);
  const set = (value: string | string[] | undefined) => {
    const next = { ...attributes, [group]: value };
    onChange(group === 'gender' ? withGender(next, options) : next);
  };
  const list = (options.get(group) ?? []).filter((o) => suits(o, gender));
  if (list.length === 0) return null;
  const tiles: PickerOption[] = list.map((o) => ({ value: o.key, title: o.label, imageUrl: o.previewUrl }));
  const optional = !REQUIRED_AVATAR_GROUPS.includes(group);
  const label = t(`groups.${group}`) + (optional ? ` · ${t('optional')}` : '');
  if (MULTI_AVATAR_GROUPS.includes(group)) {
    return (
      <MultiPickerField
        label={label}
        placeholder={t('none')}
        options={tiles}
        values={keysOf(attributes[group])}
        onChange={set}
        max={MAX_MULTI_OPTIONS}
        countLabel={(count, max) => t('chosen', { count, max })}
        doneLabel={t('done')}
      />
    );
  }
  return (
    <PickerField
      label={label}
      placeholder={t('notSet')}
      closeLabel={t('close')}
      options={optional ? [{ value: '', title: t('notSet'), description: t('notSetHint'), icon: <CircleSlash aria-hidden className="size-6" />, imageUrl: null }, ...tiles] : tiles}
      value={keysOf(attributes[group])[0] ?? (optional ? '' : null)}
      onChange={(value) => set(value || undefined)}
    />
  );
}

/**
 * All avatar choices as fields that open a pop-up of example tiles, grouped in sections.
 * Options that don't suit the chosen gender are left out.
 */
export function AvatarAttributesForm({
  attributes,
  onChange,
  options,
}: {
  attributes: AvatarAttributes;
  onChange: (next: AvatarAttributes) => void;
  options: AvatarOptions;
}) {
  const t = useTranslations('avatars.studio');
  const field = (group: AvatarGroup) => <AvatarGroupField key={group} group={group} attributes={attributes} onChange={onChange} options={options} />;

  return (
    <div className="flex flex-col gap-4">
      <Button type="button" variant="secondary" size="sm" className="self-start" onClick={() => onChange(randomAttributes(options))}>
        <Shuffle aria-hidden className="size-4" />
        {t('surprise')}
      </Button>
      {SECTIONS.map((section) => {
        const count = section.groups.reduce((n, g) => n + keysOf(attributes[g]).length, 0);
        return (
          <details key={section.key} open={section.open} className="group rounded-[var(--radius-panel)] bg-surface ring-1 ring-line">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 font-medium">
              <span>
                {t(`sections.${section.key}`)}
                <span className="ml-2 text-sm font-normal text-ink-muted tabular-nums">{t('sectionCount', { count })}</span>
              </span>
              <ChevronDown aria-hidden className="size-4 text-ink-muted transition-transform group-open:rotate-180" />
            </summary>
            <div className="grid gap-4 border-t border-line p-4 sm:grid-cols-2">{section.groups.map(field)}</div>
          </details>
        );
      })}
    </div>
  );
}
