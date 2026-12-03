import { z } from 'zod';
import type { ModelSpec, ReferenceRole } from '@ellie/mod-models/contracts';
import type { AvatarAttributeValues, PresetCategory, PromptPreset } from '@ellie/mod-prompt-library/contracts';
import type { ScenePresetKeys, TemplateConfig } from '@ellie/mod-templates/contracts';

/** Bump on any change that alters prompt output; recorded with every generation. */
export const ENGINE_VERSION = '1.4.0';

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

/** Avatar attribute groups are defined once, by the prompt library. */
export type { AvatarGroup as AvatarAttributeGroup } from '@ellie/mod-prompt-library/contracts';

// ---- Brand house style ----

const hexColor = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, 'Use a colour like #1A2B3C')
  .transform((v) => v.toUpperCase());

/**
 * A product's house style: the brand's colours, type and graphic look. Detected from the product
 * photos and editable by the user; applied to all text and graphics Ellie puts on an image.
 */
export const BrandStyle = z.object({
  palette: z.object({
    /** The colour people associate with the brand (packaging, logo). */
    primary: hexColor,
    secondary: hexColor,
    /** For highlights: buttons, badges, price. */
    accent: hexColor,
    /** Text colour; always readable on `background`. */
    text: hexColor,
    /** Calm base for cards and panels. */
    background: hexColor,
  }),
  typography: z.object({
    headline: z.string().trim().min(3).max(80),
    body: z.string().trim().min(3).max(80),
  }),
  graphicStyle: z.string().trim().min(3).max(200),
  mood: z.string().trim().min(3).max(120),
  source: z.enum(['detected', 'edited']),
});
export type BrandStyle = z.infer<typeof BrandStyle>;

export interface BrandStyleInput {
  product: Pick<ProductSnapshot, 'name' | 'brand' | 'description'>;
  /** Dominant colours measured from the product photos, most common first. */
  measuredColors: { hex: string; share: number }[];
}

/** Port: writes the house-style request for a text model and validates the answer (server-side only). */
export interface BrandStyleAnalyst {
  request(input: BrandStyleInput): PlannerRequest;
  /** Validates, and repairs unreadable text/background combinations. */
  parse(output: unknown): BrandStyle;
}

export const BRAND_STYLE_ANALYST = Symbol('BRAND_STYLE_ANALYST');

export interface ProductSnapshot {
  name: string;
  brand: string;
  description: string | null;
  /** The product's house style; null = Ellie's neutral look. */
  brandStyle?: BrandStyle | null;
  /** Ordered: the cover first. */
  referenceImageIds: string[];
}

export interface AvatarSnapshot {
  name: string;
  /** Avatar preset keys per attribute group (from the prompt library "avatars" category). */
  attributes: AvatarAttributeValues;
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
  /** The user's own description of the image (Studio prompt box). Guides the scene; never overrides product fidelity. */
  brief?: string;
  /** Scene choices the user made explicitly; these are never varied. */
  overrides?: ScenePresetKeys;
  /** Carousel slides: which slide this is and the (user-approved) plan it belongs to. */
  slide?: { role: CarouselRole; plan: CarouselPlan };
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
  /** The house-style palette used (only when the product has one); overlay text reuses it. */
  brandPalette?: BrandStyle['palette'];
}

export type { PresetCategory };

/** Port: builds a provider-ready prompt. Implemented by the Prompt Engine (server-side only). */
export interface PromptBuilder {
  build(input: PromptInput, presets: readonly PromptPreset[]): PromptSpec;
}

export const PROMPT_BUILDER = Symbol('PROMPT_BUILDER');

// ---- Carousels ----

/** Languages the on-image copy can be written in. */
export const CarouselLanguage = z.enum(['nl', 'en', 'de', 'fr']);
export type CarouselLanguage = z.infer<typeof CarouselLanguage>;

/** The three slides of a product carousel, in order. */
export const CAROUSEL_ROLES = ['problem', 'solution', 'conversion'] as const;
export type CarouselRole = (typeof CAROUSEL_ROLES)[number];

/** Simple line icons the image model draws next to a benefit. */
export const BenefitIcon = z.enum(['thermometer', 'stretch', 'ruler', 'sparkle', 'heart', 'shield', 'leaf', 'bolt', 'clock', 'droplet', 'sun', 'star', 'check', 'gift', 'truck', 'tag']);
export type BenefitIcon = z.infer<typeof BenefitIcon>;

const copy = (max: number) => z.string().trim().min(1, 'Fill this in').max(max, `Keep it under ${max} characters`);
const sceneText = z.string().trim().min(10, 'Describe the scene').max(500);

/**
 * The story of a product carousel, written by the planner and editable by the user before any
 * image is made. Text limits keep the copy short enough to read on a phone.
 */
export const CarouselPlan = z.object({
  language: CarouselLanguage,
  /** The one person shown on every slide (age, look, hair, clothing). */
  persona: z.string().trim().min(10).max(300),
  problem: z.object({
    scene: sceneText,
    headline: copy(40),
    captions: z.array(copy(70)).min(1).max(2),
  }),
  solution: z.object({
    scene: sceneText,
    headline: copy(40),
    lines: z.array(copy(80)).min(1).max(2),
    /** The close-up inset that shows how the product works (e.g. the fleece on the inside). */
    detail: z.string().trim().min(5).max(200),
  }),
  conversion: z.object({
    scene: sceneText,
    title: copy(30),
    benefits: z.array(z.object({ label: copy(30), icon: BenefitIcon })).min(3).max(5),
    claim: copy(36),
    cta: copy(36),
  }),
});
export type CarouselPlan = z.infer<typeof CarouselPlan>;

export interface CarouselPlanInput {
  product: Pick<ProductSnapshot, 'name' | 'brand' | 'description' | 'brandStyle'>;
  language: CarouselLanguage;
  /** Optional direction from the Studio prompt box (occasion, audience…). */
  direction?: string;
  /** Description of the saved avatar, when one is used: the persona must match it. */
  avatar?: string | null;
}

/** A provider-neutral request for a text model with a JSON answer. */
export interface PlannerRequest {
  system: string;
  prompt: string;
  responseSchema: Record<string, unknown>;
}

/** Port: writes the planner request and turns the model's answer into a valid plan (server-side only). */
export interface CarouselPlanner {
  request(input: CarouselPlanInput): PlannerRequest;
  /** Repairs harmless overflows (too long, too many) and validates; throws on anything else. */
  parse(output: unknown, language: CarouselLanguage): CarouselPlan;
}

export const CAROUSEL_PLANNER = Symbol('CAROUSEL_PLANNER');
