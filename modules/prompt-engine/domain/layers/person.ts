import type { ModelProvider } from '@ellie/mod-models/contracts';
import { AVATAR_GROUPS } from '@ellie/mod-prompt-library/contracts';
import type { AvatarSnapshot } from '../../contracts';
import type { PresetIndex } from '../preset-index';
import { promptFragment } from '../preset-index';
import type { PromptDraft } from '../prompt-draft';

const FALLBACK = 'a friendly, natural-looking adult';

/** Turns avatar attributes (prompt-library "avatars" presets) into one consistent description. */
export function describePerson(
  avatar: AvatarSnapshot | null,
  presets: PresetIndex,
  provider: ModelProvider,
  draft: PromptDraft,
): string {
  if (!avatar) return FALLBACK;
  if (avatar.kind === 'self') return describeSelf(avatar, presets, provider, draft);
  // Group order (prompt library) gives natural phrasing: "a woman in their twenties of … descent, with …".
  const parts: string[] = [];
  for (const group of AVATAR_GROUPS) {
    const value = avatar.attributes[group];
    const keys = value === undefined ? [] : Array.isArray(value) ? value : [value];
    for (const key of keys) {
      const preset = presets.get('avatars', key);
      draft.presetVersions[`avatars/${key}`] = preset.version;
      parts.push(promptFragment(preset, provider));
    }
  }
  if (parts.length === 0) return FALLBACK;
  // Identity words read as one phrase ("a woman in their twenties of … descent"); the rest as a list.
  const identityCount = (['gender', 'ageRange', 'ethnicity'] as const).filter((g) => avatar.attributes[g]).length;
  const identity = parts.slice(0, identityCount).join(' ');
  const details = parts.slice(identityCount);
  const head = avatar.attributes.gender ? identity : `a person ${identity}`.trim();
  return [head, ...details].join(', ');
}

/**
 * The user themself: the photos show who they are; the words only add what photos can't
 * (age, height, their own notes). The name is never used, so it can't end up written in the image.
 */
function describeSelf(avatar: AvatarSnapshot, presets: PresetIndex, provider: ModelProvider, draft: PromptDraft): string {
  const traits: string[] = [];
  for (const group of ['gender', 'ageRange', 'height', 'bodyType'] as const) {
    const key = avatar.attributes[group];
    if (typeof key !== 'string') continue;
    const preset = presets.get('avatars', key);
    draft.presetVersions[`avatars/${key}`] = preset.version;
    traits.push(promptFragment(preset, provider));
  }
  const notes = avatar.notes?.trim() ? `; ${avatar.notes.trim()}` : '';
  return `the exact person shown in the identity reference photos (${traits.join(', ') || 'an adult'}${notes})`;
}
