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

export const AvatarOptionData = z.object({
  group: z.enum(['gender', 'ageRange', 'ethnicity', 'skinTone', 'hairStyle', 'hairColor', 'bodyType', 'outfit']),
});
export type AvatarOptionData = z.infer<typeof AvatarOptionData>;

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
}

export type PromptLibraryDto = Record<PresetCategory, PresetDto[]>;

export function toPresetDto(preset: PromptPreset): PresetDto {
  return {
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
