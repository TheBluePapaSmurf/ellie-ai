import { z } from 'zod';
import type { ModelSpec, ReferenceRole } from '@ellie/mod-models/contracts';
import type { PresetCategory, PromptPreset } from '@ellie/mod-prompt-library/contracts';
import type { ScenePresetKeys, TemplateConfig } from '@ellie/mod-templates/contracts';

/** Bump on any change that alters prompt output; recorded with every generation. */
export const ENGINE_VERSION = '1.0.0';

export const TextMode = z.enum(['none', 'in-model', 'overlay']);
export type TextMode = z.infer<typeof TextMode>;

export const TextContent = z.object({
  headline: z.string().trim().max(40).optional(),
  price: z.string().trim().max(12).optional(),
  cta: z.string().trim().max(24).optional(),
});
export type TextContent = z.infer<typeof TextContent>;

export const TextSettings = z
  .object({ mode: TextMode, content: TextContent.optional() })
  .refine(
    (t) => t.mode === 'none' || Boolean(t.content?.headline || t.content?.price || t.content?.cta),
    { message: 'Add a headline, price or call to action, or choose “No text”', path: ['content'] },
  );
export type TextSettings = z.infer<typeof TextSettings>;

export type AvatarAttributeGroup =
  | 'gender'
  | 'ageRange'
  | 'ethnicity'
  | 'skinTone'
  | 'hairStyle'
  | 'hairColor'
  | 'bodyType'
  | 'outfit';

export interface ProductSnapshot {
  name: string;
  brand: string;
  description: string | null;
  /** Ordered: the cover first. */
  referenceImageIds: string[];
}

export interface AvatarSnapshot {
  name: string;
  /** Avatar preset keys per attribute group (from the prompt library "avatars" category). */
  attributes: Partial<Record<AvatarAttributeGroup, string>>;
  /** Portrait used as identity reference, when the model supports it. */
  referenceImageId: string | null;
}

export interface PromptInput {
  template: TemplateConfig;
  model: ModelSpec;
  /** Null only for the avatar portrait (no product in the image). */
  product: ProductSnapshot | null;
  avatar?: AvatarSnapshot | null;
  aspectRatio: string;
  quality: string;
  platform?: 'tiktok' | 'instagram';
  text: TextSettings;
  /** Scene choices the user made explicitly; these are never varied. */
  overrides?: ScenePresetKeys;
  /** Position in a batch (0 = first). Same seed + index ⇒ same prompt. */
  variation?: { index: number; seed: string };
}

export interface PromptReference {
  role: ReferenceRole;
  imageId: string;
}

/** Everything needed to call a provider AND to reproduce or audit the prompt later. */
export interface PromptSpec {
  /** Final provider-formatted prompt (negatives already phrased inline where the model needs it). */
  positive: string;
  /** The raw negative list, for providers with a separate field and for auditing. */
  negative: string;
  references: PromptReference[];
  params: { aspectRatio: string; quality: string } & Record<string, unknown>;
  engineVersion: string;
  templateId: string;
  templateVersion: string;
  /** Scene presets actually used (after defaults, overrides and variation). */
  scene: ScenePresetKeys;
  /** `category/key` → version of every preset that contributed. */
  presetVersions: Record<string, number>;
  /** Names of the layers that contributed, in order. */
  layerTrace: string[];
}

export type { PresetCategory };

/** Port: builds a provider-ready prompt. Implemented by the Prompt Engine (server-side only). */
export interface PromptBuilder {
  build(input: PromptInput, presets: readonly PromptPreset[]): PromptSpec;
}

export const PROMPT_BUILDER = Symbol('PROMPT_BUILDER');
