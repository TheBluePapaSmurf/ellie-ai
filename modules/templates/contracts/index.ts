import { z } from 'zod';
import { SCENE_CATEGORIES, type SceneCategory } from '@ellie/mod-prompt-library/contracts';

/**
 * Pre-prompt templates are DECLARATIVE: they choose the subject mode, default presets, what the
 * user may override and where bulk variation comes from. They contain no prompt text — the Prompt
 * Engine turns them into prompts. Adding a template = adding a config object here.
 */

/** `carousel-slide`: one slide of a planned carousel; the slide role and plan come with the request. */
export const SubjectMode = z.enum(['product-only', 'person-with-product', 'avatar-portrait', 'carousel-slide']);
export type SubjectMode = z.infer<typeof SubjectMode>;

const sceneShape = Object.fromEntries(SCENE_CATEGORIES.map((c) => [c, z.string().optional()])) as Record<
  SceneCategory,
  z.ZodOptional<z.ZodString>
>;
export const ScenePresetKeys = z.object(sceneShape);
export type ScenePresetKeys = Partial<Record<SceneCategory, string>>;

export const TemplateConfig = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  /** Semver; recorded with every generation for reproducibility. */
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
  name: z.string(),
  description: z.string(),
  subject: SubjectMode,
  /** Whether a saved avatar can be attached (person templates). */
  acceptsAvatar: z.boolean(),
  defaults: ScenePresetKeys,
  /** Categories the user may change in the Studio. */
  overridable: z.array(z.enum(SCENE_CATEGORIES)),
  negativePresets: z.array(z.string()).min(1),
  /** Pools the engine draws from for image #2, #3… in a batch (categories the user didn't fix). */
  variation: z.partialRecord(z.enum(SCENE_CATEGORIES), z.array(z.string()).min(1)),
  recommendedAspectRatio: z.string(),
  sortOrder: z.number().int(),
  /** Shown in the Studio. Internal templates (e.g. the avatar portrait) are used by the system only. */
  listed: z.boolean(),
});
export type TemplateConfig = z.infer<typeof TemplateConfig>;

/** A Studio template plus its example image (null until `pnpm presets:previews --only=templates` made one). */
export type TemplateDto = TemplateConfig & { previewUrl: string | null };

/** Example image URL per template id (`GET /api/templates/previews`). */
export type TemplatePreviewsDto = Record<string, string>;

const productOnly: TemplateConfig = {
  id: 'product-only',
  version: '1.0.0',
  name: 'Product only',
  description: 'Your product as the hero of the shot, no people.',
  subject: 'product-only',
  acceptsAvatar: false,
  defaults: {
    styles: 'realistic',
    lighting: 'softbox',
    camera: 'eye-level',
    lenses: '50mm',
    composition: 'centered',
    environments: 'studio',
  },
  overridable: ['styles', 'lighting', 'camera', 'lenses', 'composition', 'environments'],
  negativePresets: ['general', 'product-only'],
  variation: {
    camera: ['eye-level', 'low-angle', 'close-up', 'top-down'],
    composition: ['centered', 'rule-of-thirds', 'negative-space'],
    environments: ['studio', 'kitchen', 'bedroom', 'outdoor'],
  },
  recommendedAspectRatio: '9:16',
  sortOrder: 10,
  listed: true,
};

const personWithProduct: TemplateConfig = {
  id: 'person-with-product',
  version: '1.0.0',
  name: 'Person with product',
  description: 'A person holding or using your product. Pick a saved avatar to keep the same face.',
  subject: 'person-with-product',
  acceptsAvatar: true,
  defaults: {
    styles: 'realistic',
    lighting: 'natural',
    camera: 'eye-level',
    lenses: '50mm',
    composition: 'rule-of-thirds',
    environments: 'bedroom',
    poses: 'holding-product',
  },
  overridable: ['styles', 'lighting', 'camera', 'lenses', 'composition', 'environments', 'poses'],
  negativePresets: ['general', 'person-with-product'],
  variation: {
    poses: ['holding-product', 'presenting', 'using-product', 'sitting'],
    camera: ['eye-level', 'close-up', 'low-angle'],
    environments: ['bedroom', 'kitchen', 'outdoor', 'gym'],
  },
  recommendedAspectRatio: '9:16',
  sortOrder: 20,
  listed: true,
};

/**
 * A vertical, phone-native shot made for WhatsApp Status (which also disappears after 24 hours):
 * casual UGC look, close and bold, with free space for a short price or deal line.
 */
const whatsappStatus: TemplateConfig = {
  id: 'whatsapp-status',
  version: '1.0.0',
  name: 'WhatsApp Status',
  description: 'A vertical, phone-style shot for your WhatsApp Status, with room for a price or deal.',
  subject: 'product-only',
  acceptsAvatar: false,
  defaults: {
    styles: 'ugc',
    lighting: 'natural',
    camera: 'close-up',
    lenses: '35mm',
    composition: 'negative-space',
    environments: 'kitchen',
  },
  overridable: ['styles', 'lighting', 'camera', 'lenses', 'composition', 'environments'],
  negativePresets: ['general', 'product-only'],
  variation: {
    camera: ['close-up', 'eye-level', 'top-down'],
    environments: ['kitchen', 'bedroom', 'outdoor', 'studio'],
    lighting: ['natural', 'golden-hour'],
  },
  recommendedAspectRatio: '9:16',
  sortOrder: 30,
  listed: true,
};

/**
 * Internal: the identity portrait the Avatar Studio generates for a saved avatar. Clean, frontal and
 * evenly lit, so it works as an identity reference in later "person with product" images.
 */
const avatarPortrait: TemplateConfig = {
  id: 'avatar-portrait',
  version: '1.0.0',
  name: 'Avatar portrait',
  description: 'Identity portrait for a saved avatar.',
  subject: 'avatar-portrait',
  acceptsAvatar: true,
  defaults: {
    styles: 'realistic',
    lighting: 'softbox',
    camera: 'eye-level',
    lenses: '85mm',
    composition: 'centered',
    environments: 'studio',
  },
  overridable: [],
  negativePresets: ['general', 'avatar-portrait'],
  variation: {},
  recommendedAspectRatio: '3:4',
  sortOrder: 100,
  listed: false,
};

/**
 * Internal: the slides of a product carousel (problem → solution → conversion). The planner writes
 * each scene, so only style and lighting come from presets; setting and pose are part of the plan.
 */
const productCarousel: TemplateConfig = {
  id: 'product-carousel',
  version: '1.0.0',
  name: 'Product carousel',
  description: 'Three slides: the problem, the product as the solution, and why to buy it now.',
  subject: 'carousel-slide',
  acceptsAvatar: true,
  defaults: {
    styles: 'realistic',
    lighting: 'natural',
    camera: 'eye-level',
    lenses: '35mm',
    composition: 'rule-of-thirds',
  },
  overridable: ['styles', 'lighting'],
  negativePresets: ['general'],
  variation: {},
  recommendedAspectRatio: '3:4',
  sortOrder: 110,
  listed: false,
};

/** All templates, ordered for display. */
export const TEMPLATES: readonly TemplateConfig[] = [productOnly, personWithProduct, whatsappStatus, avatarPortrait, productCarousel];

/** Templates users can pick in the Studio. */
export const LISTED_TEMPLATES: readonly TemplateConfig[] = TEMPLATES.filter((t) => t.listed);

export const AVATAR_PORTRAIT_TEMPLATE_ID = avatarPortrait.id;
export const PRODUCT_CAROUSEL_TEMPLATE_ID = productCarousel.id;
export const WHATSAPP_STATUS_TEMPLATE_ID = whatsappStatus.id;

export function findTemplate(id: string): TemplateConfig | undefined {
  return TEMPLATES.find((t) => t.id === id);
}

export const TEMPLATES_API = '/api/templates';
export const TEMPLATE_PREVIEWS_API = '/api/templates/previews';
