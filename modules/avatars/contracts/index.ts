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

// ---- Self avatars (the user, from their own photos) ----

/** Bump when the confirmation text changes; stored with every self avatar. */
export const SELF_AVATAR_CONSENT_VERSION = 1;
export const MIN_SELF_PHOTOS = 3;
export const MAX_SELF_PHOTOS = 12;
export const RECOMMENDED_SELF_PHOTOS = { min: 8, max: 10 } as const;
/** Shortest side in px: smaller photos are refused; below `GOOD_SELF_PHOTO_SIDE` we warn. */
export const MIN_SELF_PHOTO_SIDE = 768;
export const GOOD_SELF_PHOTO_SIDE = 1200;
export const ALLOWED_PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

/** What a self avatar describes in words; the photos show the rest. Gender and age are required. */
export const SELF_AVATAR_GROUPS = ['gender', 'ageRange', 'bodyType', 'height'] as const satisfies readonly AvatarGroup[];

export const SelfAvatarAttributes = z
  .object({ gender: presetKey, ageRange: presetKey, bodyType: presetKey.optional(), height: presetKey.optional() })
  .strict();

/** An existing photo (keep/reorder) or a fresh upload. Position = order in the list (0 = main photo). */
export const AvatarPhotoRef = z.union([z.object({ id: z.uuid() }), z.object({ uploadKey: z.string().min(1).max(300) })]);
export type AvatarPhotoRef = z.infer<typeof AvatarPhotoRef>;

const selfPhotos = z
  .array(AvatarPhotoRef)
  .min(MIN_SELF_PHOTOS, `Add at least ${MIN_SELF_PHOTOS} photos of yourself`)
  .max(MAX_SELF_PHOTOS, `Add at most ${MAX_SELF_PHOTOS} photos`);

/** Required every time photos are saved: the user confirms they are the person in them. */
const consent = z.literal(true, 'Confirm that the photos show you, and only you');

export const CreateSelfAvatarInput = z.object({
  name: z.string().trim().min(1, 'Enter your name').max(40),
  attributes: SelfAvatarAttributes,
  notes: z.string().trim().max(200, 'Keep it under 200 characters').optional(),
  photos: selfPhotos,
  consent,
  modelKey: z.string().min(1),
  quality: z.string().min(1),
});
export type CreateSelfAvatarInput = z.infer<typeof CreateSelfAvatarInput>;

/** New photos (and/or description) for the self avatar; a new portrait is made from them. */
export const UpdateSelfAvatarInput = CreateSelfAvatarInput;
export type UpdateSelfAvatarInput = CreateSelfAvatarInput;

export const CreateAvatarUploadInput = z.object({
  contentType: z.enum(ALLOWED_PHOTO_TYPES, 'Use a JPG, PNG or WebP photo'),
  sizeBytes: z.number().int().positive().max(MAX_PHOTO_BYTES, 'Photos can be at most 10 MB'),
});
export type CreateAvatarUploadInput = z.infer<typeof CreateAvatarUploadInput>;

export interface AvatarPhotoDto {
  id: string;
  width: number;
  height: number;
  thumbUrl: string;
}

export const RegenerateAvatarInput = z.object({ modelKey: z.string().min(1), quality: z.string().min(1) });
export type RegenerateAvatarInput = z.infer<typeof RegenerateAvatarInput>;

export const RenameAvatarInput = z.object({ name: z.string().trim().min(1).max(40) });
export type RenameAvatarInput = z.infer<typeof RenameAvatarInput>;

export type AvatarStatus = 'generating' | 'ready' | 'failed';
export type AvatarKind = 'fictional' | 'self';

export interface AvatarDto {
  id: string;
  kind: AvatarKind;
  name: string;
  attributes: AvatarAttributes;
  status: AvatarStatus;
  /** 512px portrait (null until the first portrait is ready). */
  portraitUrl: string | null;
  createdAt: string;
  /** Self avatars only. */
  notes?: string | null;
  photos?: AvatarPhotoDto[];
}

export const AVATARS_API = '/api/avatars';
