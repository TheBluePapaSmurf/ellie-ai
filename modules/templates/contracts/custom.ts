import { z } from 'zod';
import { SCENE_CATEGORIES, type SceneCategory } from '@ellie/mod-prompt-library/contracts';
import type { TemplateConfig } from './config';

/**
 * Custom templates ("My templates"): a user's OWN master prompt (positive + negative) that works
 * with every product in their library. Unlike Ellie's built-in templates these DO carry prompt
 * text: it is the user's text, stored per user and only ever shown to its owner.
 *
 * Besides the prompt a custom template says what it may be combined with: which scene presets
 * (style, light, camera…) the Studio offers, which on-image texts it allows and which products it
 * is meant for.
 */

/** A custom template's id in jobs, settings and media: `custom-<uuid>` (fits `TemplateConfig.id`). */
export const CUSTOM_TEMPLATE_PREFIX = 'custom-';

export function customTemplateId(id: string): string {
  return `${CUSTOM_TEMPLATE_PREFIX}${id}`;
}

/** The row id inside a `custom-<uuid>` template id, or null when it isn't one. */
export function customTemplateRowId(templateId: string): string | null {
  if (!templateId.startsWith(CUSTOM_TEMPLATE_PREFIX)) return null;
  const id = templateId.slice(CUSTOM_TEMPLATE_PREFIX.length);
  return z.uuid().safeParse(id).success ? id : null;
}

export const CUSTOM_TEMPLATE_LIMITS = {
  name: 60,
  description: 200,
  positivePrompt: 6000,
  minPositivePrompt: 20,
  negativePrompt: 2000,
  /** Products a template can be limited to. */
  products: 200,
  /** Presets linked per scene category. */
  presetsPerCategory: 40,
  /** Templates per user. */
  perUser: 50,
} as const;

/**
 * Placeholders a prompt may use; the Prompt Engine fills them per product (and avatar):
 * `{product}` = "the <brand> <name>", `{name}`, `{brand}`, `{description}` and `{person}` (the
 * chosen avatar's description). A prompt without `{product}` still works: Ellie adds a line that
 * names the product.
 */
export const CUSTOM_PLACEHOLDERS = ['product', 'name', 'brand', 'description', 'person'] as const;
export type CustomPlaceholder = (typeof CUSTOM_PLACEHOLDERS)[number];

/** How text gets on the image (the same three modes as the Studio). */
export const TemplateTextMode = z.enum(['none', 'in-model', 'overlay']);
export type TemplateTextMode = z.infer<typeof TemplateTextMode>;

/** Which on-image texts a template allows. */
export const TemplateTextUse = z.object({
  /** Text modes the Studio offers for this template (at least one). */
  modes: z.array(TemplateTextMode).min(1, 'Allow at least one text option').max(3),
  headline: z.boolean(),
  cta: z.boolean(),
  /** Price, deal, bundle and free shipping. */
  offer: z.boolean(),
});
export type TemplateTextUse = z.infer<typeof TemplateTextUse>;

const presetKey = z.string().regex(/^[a-z0-9-]+$/).max(60);

/**
 * One linked scene category: the presets the Studio may offer, and the one used when the user
 * leaves it on "Automatic" (null = nothing is added; the prompt itself decides).
 */
export const SceneLink = z.object({
  allowed: z.array(presetKey).min(1).max(CUSTOM_TEMPLATE_LIMITS.presetsPerCategory),
  default: presetKey.nullable(),
});
export type SceneLink = z.infer<typeof SceneLink>;

const sceneLinkShape = Object.fromEntries(SCENE_CATEGORIES.map((c) => [c, SceneLink.optional()])) as Record<SceneCategory, z.ZodOptional<typeof SceneLink>>;
export const SceneLinks = z.object(sceneLinkShape);
export type SceneLinks = Partial<Record<SceneCategory, SceneLink>>;

export const SaveCustomTemplateInput = z
  .object({
    name: z.string().trim().min(1, 'Give the template a name').max(CUSTOM_TEMPLATE_LIMITS.name),
    description: z.string().trim().max(CUSTOM_TEMPLATE_LIMITS.description).default(''),
    positivePrompt: z
      .string()
      .trim()
      .min(CUSTOM_TEMPLATE_LIMITS.minPositivePrompt, 'Write the prompt (at least a sentence)')
      .max(CUSTOM_TEMPLATE_LIMITS.positivePrompt, `Keep the prompt under ${CUSTOM_TEMPLATE_LIMITS.positivePrompt} characters`),
    negativePrompt: z.string().trim().max(CUSTOM_TEMPLATE_LIMITS.negativePrompt, `Keep the negative prompt under ${CUSTOM_TEMPLATE_LIMITS.negativePrompt} characters`).default(''),
    /** The image shows a person: an avatar can be attached and poses can be linked. */
    person: z.boolean(),
    /** Scene categories this template may be combined with; a category left out isn't offered. */
    scene: SceneLinks,
    text: TemplateTextUse,
    /** Products this template is meant for; null = every product. */
    productIds: z.array(z.uuid()).min(1, 'Choose at least one product, or allow every product').max(CUSTOM_TEMPLATE_LIMITS.products).nullable(),
    aspectRatio: z.string().regex(/^\d{1,2}:\d{1,2}$/),
    /** Add Ellie's general quality negatives (blurry, warped product, watermarks…) to the template's own. */
    standardNegatives: z.boolean(),
    /** Keep product, faces and text out of the zones where TikTok draws its buttons and caption. */
    safeArea: z.boolean(),
  })
  .superRefine((input, ctx) => {
    for (const category of SCENE_CATEGORIES) {
      const link = input.scene[category];
      if (!link) continue;
      if (category === 'poses' && !input.person) ctx.addIssue({ code: 'custom', path: ['scene', category], message: 'Poses need a template with a person' });
      if (link.default && !link.allowed.includes(link.default)) ctx.addIssue({ code: 'custom', path: ['scene', category, 'default'], message: 'The default must be one of the linked options' });
    }
  });
export type SaveCustomTemplateInput = z.infer<typeof SaveCustomTemplateInput>;

/** A saved custom template, as its owner sees it. */
export interface CustomTemplateDto extends SaveCustomTemplateInput {
  id: string;
  /** `custom-<id>`: what the Studio and jobs use as template id. */
  templateId: string;
  /** Goes up with every save; recorded with each generation (`templateVersion` = `<revision>.0.0`). */
  revision: number;
  createdAt: string;
  updatedAt: string;
}

/** What the Studio needs to know about a custom template (never the prompt text). */
export interface CustomTemplateRules {
  text: TemplateTextUse;
  /** Preset keys the Studio may offer per linked category. */
  allowed: Partial<Record<SceneCategory, string[]>>;
  /** null = every product. */
  productIds: string[] | null;
}

/** The declarative config the Prompt Engine and the Studio work with (pure). */
export function customTemplateConfig(template: Pick<CustomTemplateDto, 'id' | 'revision' | 'name' | 'description' | 'person' | 'scene' | 'aspectRatio' | 'standardNegatives'>): TemplateConfig {
  const linked = SCENE_CATEGORIES.filter((category) => template.scene[category]);
  const defaults: Partial<Record<SceneCategory, string>> = {};
  for (const category of linked) {
    const key = template.scene[category]!.default;
    if (key) defaults[category] = key;
  }
  return {
    id: customTemplateId(template.id),
    version: `${template.revision}.0.0`,
    name: template.name,
    description: template.description,
    subject: template.person ? 'person-with-product' : 'product-only',
    acceptsAvatar: template.person,
    defaults,
    overridable: linked,
    negativePresets: template.standardNegatives ? ['general'] : [],
    variation: {},
    recommendedAspectRatio: template.aspectRatio,
    sortOrder: 0,
    listed: true,
  };
}

export function customTemplateRules(template: Pick<CustomTemplateDto, 'scene' | 'text' | 'productIds'>): CustomTemplateRules {
  const allowed: Partial<Record<SceneCategory, string[]>> = {};
  for (const category of SCENE_CATEGORIES) {
    const link = template.scene[category];
    if (link) allowed[category] = link.allowed;
  }
  return { text: template.text, allowed, productIds: template.productIds };
}

/** What a generation asks of a custom template (checked by `customTemplateProblem`). */
export interface CustomTemplateRequest {
  textMode: TemplateTextMode;
  headline: boolean;
  cta: boolean;
  offer: boolean;
  overrides: Partial<Record<SceneCategory, string | undefined>>;
  productIds: readonly string[];
}

/**
 * Why a request doesn't fit a custom template's rules, or null when it fits. Pure: the Studio
 * hides what isn't allowed, the API refuses it with this message.
 */
export function customTemplateProblem(rules: CustomTemplateRules, request: CustomTemplateRequest): string | null {
  if (!rules.text.modes.includes(request.textMode)) return 'This template doesn’t allow this text option';
  if (request.textMode !== 'none') {
    if (request.headline && !rules.text.headline) return 'This template doesn’t use a headline';
    if (request.cta && !rules.text.cta) return 'This template doesn’t use a call to action';
    if (request.offer && !rules.text.offer) return 'This template doesn’t show a price or deal';
  }
  for (const category of SCENE_CATEGORIES) {
    const key = request.overrides[category];
    if (!key) continue;
    if (!rules.allowed[category]?.includes(key)) return `This template doesn’t allow that ${category} option`;
  }
  if (rules.productIds) {
    const fits = new Set(rules.productIds);
    if (request.productIds.some((id) => !fits.has(id))) {
      return request.productIds.length === 1 ? 'This template isn’t meant for this product' : 'This template isn’t meant for every chosen product';
    }
  }
  return null;
}

/** Everything generation needs from a custom template (server-side only). */
export interface CustomTemplateForGeneration {
  config: TemplateConfig;
  /** The user's master prompt, placeholders not yet filled in. */
  prompt: { positive: string; negative: string };
  rules: CustomTemplateRules;
  safeArea: boolean;
}

/** Port for the generation module: the user's own template by its `custom-<uuid>` id. */
export interface CustomTemplateSource {
  getForGeneration(userId: string, templateId: string): Promise<CustomTemplateForGeneration | null>;
}

export const CUSTOM_TEMPLATE_SOURCE = Symbol('CUSTOM_TEMPLATE_SOURCE');

export const CUSTOM_TEMPLATES_API = '/api/templates/custom';
export const CUSTOM_TEMPLATES_QUERY_KEY = ['templates', 'custom'] as const;
