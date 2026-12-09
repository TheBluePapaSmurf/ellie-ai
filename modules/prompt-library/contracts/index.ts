import { z } from 'zod';

/**
 * Public contract of the prompt library. Prompt fragments are Ellie's core IP: they exist only in
 * the server-side `PromptPreset` type and are NEVER part of the browser DTO.
 */

export const PresetCategory = z.enum([
  'styles',
  'lighting',
  'camera',
  'lenses',
  'composition',
  'environments',
  'poses',
  'avatars',
  'typography',
  'safe-areas',
  'negative-prompts',
  /** Briefs of the post templates (key = template id in kebab-case, data.templateId = id). */
  'post-templates',
]);
export type PresetCategory = z.infer<typeof PresetCategory>;

/** Categories a user can choose from in the Studio ("Advanced"). */
export const SCENE_CATEGORIES = [
  'styles',
  'lighting',
  'camera',
  'lenses',
  'composition',
  'environments',
  'poses',
] as const satisfies readonly PresetCategory[];
export type SceneCategory = (typeof SCENE_CATEGORIES)[number];

/** Rectangle in fractions of the frame (0–1), origin top-left. */
export const FrameRect = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  w: z.number().min(0).max(1),
  h: z.number().min(0).max(1),
});
export type FrameRect = z.infer<typeof FrameRect>;

export const SafeAreaData = z.object({
  platform: z.enum(['tiktok', 'instagram']),
  aspectRatio: z.string(),
  /** Where the platform draws its UI (buttons, captions): keep important content out. */
  unsafeZones: z.array(FrameRect.extend({ name: z.string() })),
  /** Area where product, faces and text are guaranteed visible. */
  safeArea: FrameRect,
  /** Short human description used in prompts, e.g. "the bottom fifth and right edge". */
  describe: z.string(),
});
export type SafeAreaData = z.infer<typeof SafeAreaData>;

/** Post-template slide formats: 9:16 fills the phone (Studio posts), 3:4 (Daily Drops, user decision 2026-12-09). */
export type PostAspectRatio = '9:16' | '3:4';

/**
 * Where TikTok's app covers a post slide, as fractions of the IMAGE height (top bar, caption zone).
 * A 9:16 slide fills the screen: the top bar covers ≈ 6 %, the caption the bottom fifth. A 3:4 slide
 * is shown with bars above and below it on a 9:16 screen (it is 75 % of the screen height): the top bar
 * falls on the bar above, the caption only reaches the bottom tenth of the image. The ONE place for
 * this: the planner, the image prompt (PostSlideLayer) and the editor's text placement use it.
 */
export const POST_SAFE_ZONE: Readonly<Record<PostAspectRatio, { top: number; bottom: number }>> = {
  '9:16': { top: 0.06, bottom: 0.2 },
  '3:4': { top: 0.03, bottom: 0.1 },
};

/** The safe zone for a slide's aspect ratio (anything else = 9:16, the strictest). */
export function postSafeZone(aspectRatio: string | null | undefined): { top: number; bottom: number } {
  return POST_SAFE_ZONE[aspectRatio as PostAspectRatio] ?? POST_SAFE_ZONE['9:16'];
}

export const TextRole = z.enum(['headline', 'price', 'cta']);
export type TextRole = z.infer<typeof TextRole>;

export const TypographyData = z.object({
  role: TextRole,
  position: z.enum(['top', 'upper-third', 'center', 'lower-safe']),
  maxChars: z.number().int().positive(),
  /** Rendering hints for the overlay editor. */
  overlay: z.object({
    fontFamily: z.string(),
    fontWeight: z.number().int(),
    sizeRatio: z.number().positive(),
    color: z.string(),
    background: z.string().nullable(),
  }),
});
export type TypographyData = z.infer<typeof TypographyData>;

/**
 * The avatar attribute groups — the ONE list (avatars, Prompt Engine and the Studio all use it).
 * Order = the order a person is described in prompts.
 */
export const AVATAR_GROUPS = [
  'gender',
  'ageRange',
  'ethnicity',
  'skinTone',
  'height',
  'headShape',
  'neck',
  'eyeShape',
  'eyeColor',
  'features',
  'facialHair',
  'distinctiveFeatures',
  'hairStyle',
  'hairColor',
  'bodyType',
  'outfit',
  'accessories',
] as const;
export type AvatarGroup = (typeof AVATAR_GROUPS)[number];

/** Groups where a person can have several options at once (e.g. freckles + a nose piercing). */
export const MULTI_AVATAR_GROUPS: readonly AvatarGroup[] = ['features', 'distinctiveFeatures', 'accessories'];
export const MAX_MULTI_OPTIONS = 3;

export const AvatarGender = z.enum(['female', 'male']);
export type AvatarGender = z.infer<typeof AvatarGender>;

export const AvatarOptionData = z.object({
  group: z.enum(AVATAR_GROUPS),
  /** Only offered for these genders (e.g. facial hair); absent = everyone. */
  genders: z.array(AvatarGender).min(1).optional(),
  /** For gender presets: which gender this option is. */
  gender: AvatarGender.optional(),
});
export type AvatarOptionData = z.infer<typeof AvatarOptionData>;

/** An avatar's chosen options: one preset key per group, a list for multi-choice groups. */
export type AvatarAttributeValues = Partial<Record<AvatarGroup, string | string[]>>;

/** Every chosen preset key, in description order. */
export function avatarOptionKeys(attributes: AvatarAttributeValues): string[] {
  return AVATAR_GROUPS.flatMap((group) => {
    const value = attributes[group];
    return value === undefined ? [] : Array.isArray(value) ? value : [value];
  });
}

/** Per-provider wording when a model responds better to different phrasing. */
export const ModelOverrides = z.partialRecord(
  z.enum(['openai', 'google']),
  z.object({ promptFragment: z.string().optional(), negativeFragment: z.string().optional() }),
);

/** Full preset (server-side only). */
export const PromptPreset = z.object({
  category: PresetCategory,
  key: z.string().regex(/^[a-z0-9-]+$/, 'Preset keys are lowercase-kebab-case'),
  version: z.number().int().positive(),
  label: z.string().min(1),
  description: z.string().nullable().default(null),
  promptFragment: z.string(),
  negativeFragment: z.string().nullable().default(null),
  modelOverrides: ModelOverrides.default({}),
  data: z.record(z.string(), z.unknown()).default({}),
  tags: z.array(z.string()).default([]),
  enabled: z.boolean().default(true),
  sortOrder: z.number().int().default(0),
  /** Storage key of the square example image shown on the Studio tile (set by the seed). */
  previewImageKey: z.string().nullable().default(null),
});
export type PromptPreset = z.infer<typeof PromptPreset>;

/** Browser-safe preset. */
export interface PresetDto {
  category: PresetCategory;
  key: string;
  label: string;
  description: string | null;
  tags: string[];
  /** Structured data (safe-area rectangles, typography, avatar option group). Never prompt text. */
  data: Record<string, unknown>;
  /** Signed URL of the 512px example image, when the preset has one. */
  previewUrl: string | null;
}

export type PromptLibraryDto = Record<PresetCategory, PresetDto[]>;

export function toPresetDto(preset: PromptPreset, previewUrl: string | null = null): PresetDto {
  return {
    previewUrl,
    category: preset.category,
    key: preset.key,
    label: preset.label,
    description: preset.description,
    tags: preset.tags,
    data: preset.data,
  };
}

export const PROMPT_LIBRARY_API = '/api/prompt-library';

/** Port for the generation module: the current enabled presets (server-side only). */
export interface PresetSource {
  all(): Promise<PromptPreset[]>;
}

export const PRESET_SOURCE = Symbol('PRESET_SOURCE');

// ---- Admin ----

export interface AdminPresetDto extends PromptPreset {
  /** Number of stored versions (all kept for reproducibility). */
  versions: number;
}

export const SavePresetInput = z.object({
  label: z.string().trim().min(1).max(60),
  description: z.string().trim().max(200).nullable().optional(),
  promptFragment: z.string().max(1000),
  negativeFragment: z.string().max(1000).nullable().optional(),
  modelOverrides: ModelOverrides.optional(),
  enabled: z.boolean(),
});
export type SavePresetInput = z.infer<typeof SavePresetInput>;

/** Port for the admin module (which adds checks that need other modules, e.g. templates). */
export interface PresetAdmin {
  list(): Promise<AdminPresetDto[]>;
  /** Saves a change as a NEW version; earlier versions stay for reproducibility. */
  saveVersion(category: PresetCategory, key: string, input: SavePresetInput): Promise<AdminPresetDto>;
}

export const PRESET_ADMIN = Symbol('PRESET_ADMIN');
