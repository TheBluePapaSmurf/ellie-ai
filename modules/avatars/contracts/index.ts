import { z } from 'zod';
import { AVATAR_GROUPS, MAX_MULTI_OPTIONS, MULTI_AVATAR_GROUPS, type AvatarAttributeValues, type AvatarGroup } from '@ellie/mod-prompt-library/contracts';

/** Public contract of the avatars module (Avatar Studio). Groups and options come from the prompt library. */

export { AVATAR_GROUPS, MULTI_AVATAR_GROUPS, MAX_MULTI_OPTIONS, type AvatarGroup };

/** Groups every avatar must define; the rest are optional refinements. */
export const REQUIRED_AVATAR_GROUPS: readonly AvatarGroup[] = ['gender', 'ageRange', 'skinTone', 'hairStyle', 'hairColor'];

const presetKey = z.string().regex(/^[a-z0-9-]+$/);

const multiKeys = z.array(presetKey).max(MAX_MULTI_OPTIONS, `Choose at most ${MAX_MULTI_OPTIONS}`);

export const AvatarAttributes = z
  .object(
    Object.fromEntries(AVATAR_GROUPS.map((g) => [g, (MULTI_AVATAR_GROUPS.includes(g) ? multiKeys : presetKey).optional()])) as Record<
      AvatarGroup,
      z.ZodOptional<typeof presetKey> | z.ZodOptional<typeof multiKeys>
    >,
  )
  .refine((a) => REQUIRED_AVATAR_GROUPS.every((g) => Boolean(a[g])), {
    message: 'Choose gender, age, skin tone, hairstyle and hair colour',
  });
export type AvatarAttributes = AvatarAttributeValues;

export const CreateAvatarInput = z.object({
  name: z.string().trim().min(1, 'Give your avatar a name').max(40),
  attributes: AvatarAttributes,
  modelKey: z.string().min(1),
  quality: z.string().min(1),
});
export type CreateAvatarInput = z.infer<typeof CreateAvatarInput>;

export const RegenerateAvatarInput = z.object({ modelKey: z.string().min(1), quality: z.string().min(1) });
export type RegenerateAvatarInput = z.infer<typeof RegenerateAvatarInput>;

export const RenameAvatarInput = z.object({ name: z.string().trim().min(1).max(40) });
export type RenameAvatarInput = z.infer<typeof RenameAvatarInput>;

export type AvatarStatus = 'generating' | 'ready' | 'failed';

export interface AvatarDto {
  id: string;
  name: string;
  attributes: AvatarAttributes;
  status: AvatarStatus;
  /** 512px portrait (null until the first portrait is ready). */
  portraitUrl: string | null;
  createdAt: string;
}

export const AVATARS_API = '/api/avatars';
