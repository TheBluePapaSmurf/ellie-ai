import { z } from 'zod';
import { SCENE_CATEGORIES, type SceneCategory } from '@ellie/mod-prompt-library/contracts';
import type { TemplateConfig } from './config';
import { COMMERCIAL_EVENT_KEYS, EVENT_LEAD_DAYS } from './events';

/**
 * Custom templates ("My templates"): a user's OWN master prompt (positive + negative) that works
 * with every product in their library. Unlike Ellie's built-in templates these DO carry prompt
 * text: it is the user's text, stored per user and only ever shown to its owner.
 *
 * Besides the prompt a custom template says what it may be combined with: which scene presets
 * (style, light, camera…) the Studio offers and which products it is meant for. Whether a person is
 * in the image and what text is on it is the prompt's business (or the image model's guess): Ellie
 * adds neither (user decision 2026-12-19).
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
  positivePrompt: 10000,
  minPositivePrompt: 20,
  negativePrompt: 2000,
  /** Carousels: slides per template, and each slide's own prompt. */
  minSlides: 2,
  maxSlides: 10,
  slidePrompt: 3000,
  minSlidePrompt: 10,
  /** Post copy: a fixed caption, or the direction Ellie's copywriter gets. */
  caption: 2000,
  direction: 500,
  hashtags: 5,
  /** Letters per hashtag, without the '#'. */
  hashtag: 40,
  /** Products a template can be limited to. */
  products: 200,
  /** Commercial events per template. */
  events: 10,
  /** Presets linked per scene category. */
  presetsPerCategory: 40,
  /** Templates per user. */
  perUser: 50,
} as const;

/**
 * Placeholders a prompt may use; the Prompt Engine fills them per product (and avatar):
 * `{product}` = "the <brand> <name>", `{name}`, `{brand}`, `{description}` and `{person}` (the
 * chosen avatar's description). A prompt without `{product}` still works: Ellie adds a line that
 * names the product. A prompt with `{person}` can be given an avatar (`usesPerson`).
 */
export const CUSTOM_PLACEHOLDERS = ['product', 'name', 'brand', 'description', 'person'] as const;
export type CustomPlaceholder = (typeof CUSTOM_PLACEHOLDERS)[number];

/**
 * The template's prompt places a person itself (`{person}`, in the shared prompt or a slide): then
 * the Studio offers an avatar for it. Otherwise nobody is attached and the prompt (or the image
 * model) decides whether a person is in the image.
 */
export function usesPerson(template: { positivePrompt: string; slides: readonly { prompt: string }[] }): boolean {
  return [template.positivePrompt, ...template.slides.map((slide) => slide.prompt)].some((prompt) => /\{\s*person\s*\}/i.test(prompt));
}

/**
 * What a template makes: one image per product (Studio single/bulk, Daily Drops) or a carousel of
 * slides, each with its own prompt (template test runs, Daily Drops).
 */
export const CustomTemplateFormat = z.enum(['image', 'carousel']);
export type CustomTemplateFormat = z.infer<typeof CustomTemplateFormat>;

export const TemplateSlide = z.object({
  prompt: z
    .string()
    .trim()
    .min(CUSTOM_TEMPLATE_LIMITS.minSlidePrompt, 'Write what this slide shows')
    .max(CUSTOM_TEMPLATE_LIMITS.slidePrompt, `Keep a slide under ${CUSTOM_TEMPLATE_LIMITS.slidePrompt} characters`),
});
export type TemplateSlide = z.infer<typeof TemplateSlide>;

/** "#Pre-Workout" → "#preworkout": the form TikTok's description takes. Empty when nothing is left. */
export function normaliseHashtag(tag: string): string {
  // TikTok hashtags are letters, digits and underscores only.
  const word = tag.replace(/[^\p{L}\p{N}_]+/gu, '').toLowerCase();
  return word ? `#${word}` : '';
}

/**
 * What someone typed or pasted into the hashtag field ("#sleutelhanger #cadeau, tas") → one tag
 * per word, normalised. A space, comma or '#' starts a new tag.
 */
export function splitHashtags(raw: string): string[] {
  return raw.split(/[\s,#]+/).map(normaliseHashtag).filter(Boolean);
}

/**
 * The post's caption and hashtags (Daily Drops). `product`: Ellie's copywriter writes them for each
 * product, following `caption` as the seller's direction when there is one; `hashtags` are then
 * the seller's own tags, added in front of Ellie's. `fixed`: `caption` and `hashtags` are used as
 * written for every product (placeholders {product}, {name} and {brand} filled in).
 */
export const TemplateCopy = z
  .object({
    mode: z.enum(['product', 'fixed']),
    caption: z.string().trim().max(CUSTOM_TEMPLATE_LIMITS.caption, `Keep the description under ${CUSTOM_TEMPLATE_LIMITS.caption} characters`),
    // Split and normalised first (a pasted "#a #b" is two tags), then checked.
    hashtags: z
      .array(z.string().max(CUSTOM_TEMPLATE_LIMITS.caption))
      .transform((tags) => [...new Set(tags.flatMap(splitHashtags))])
      .pipe(
        z
          .array(z.string().max(CUSTOM_TEMPLATE_LIMITS.hashtag + 1, `A hashtag can have at most ${CUSTOM_TEMPLATE_LIMITS.hashtag} letters`))
          .max(CUSTOM_TEMPLATE_LIMITS.hashtags, `At most ${CUSTOM_TEMPLATE_LIMITS.hashtags} hashtags`),
      ),
  })
  .superRefine((copy, ctx) => {
    if (copy.mode === 'fixed' && !copy.caption) ctx.addIssue({ code: 'custom', path: ['caption'], message: 'Write the description' });
    if (copy.mode === 'product' && copy.caption.length > CUSTOM_TEMPLATE_LIMITS.direction) {
      ctx.addIssue({ code: 'custom', path: ['caption'], message: `Keep the direction under ${CUSTOM_TEMPLATE_LIMITS.direction} characters` });
    }
  });
export type TemplateCopy = z.infer<typeof TemplateCopy>;

export const DEFAULT_TEMPLATE_COPY: TemplateCopy = { mode: 'product', caption: '', hashtags: [] };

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
    name: z.string().trim().min(1, 'Give the template a name').max(CUSTOM_TEMPLATE_LIMITS.name, `Keep the name under ${CUSTOM_TEMPLATE_LIMITS.name} characters`),
    description: z.string().trim().max(CUSTOM_TEMPLATE_LIMITS.description, `Keep the short description under ${CUSTOM_TEMPLATE_LIMITS.description} characters`).default(''),
    format: CustomTemplateFormat.default('image'),
    /**
     * Image: the prompt of the image. Carousel: what every slide shares (look, person, light); may
     * be empty when each slide says it all.
     */
    positivePrompt: z
      .string()
      .trim()
      .max(CUSTOM_TEMPLATE_LIMITS.positivePrompt, `Keep the prompt under ${CUSTOM_TEMPLATE_LIMITS.positivePrompt} characters`),
    /** Carousels only: the slides in order, each with its own prompt. Empty for images. */
    slides: z.array(TemplateSlide).max(CUSTOM_TEMPLATE_LIMITS.maxSlides, `At most ${CUSTOM_TEMPLATE_LIMITS.maxSlides} slides`).default([]),
    copy: TemplateCopy.default(DEFAULT_TEMPLATE_COPY),
    negativePrompt: z.string().trim().max(CUSTOM_TEMPLATE_LIMITS.negativePrompt, `Keep the negative prompt under ${CUSTOM_TEMPLATE_LIMITS.negativePrompt} characters`).default(''),
    /** Scene categories this template may be combined with; a category left out isn't offered. */
    scene: SceneLinks,
    /**
     * Commercial events this template is for (Daily Drops uses it only in the days before one, and
     * then before the product's other templates). Empty = always.
     */
    events: z
      .array(z.enum(COMMERCIAL_EVENT_KEYS))
      .max(CUSTOM_TEMPLATE_LIMITS.events, `At most ${CUSTOM_TEMPLATE_LIMITS.events} events`)
      .default([])
      .transform((keys) => [...new Set(keys)]),
    /** Days before each chosen event the template joins Daily Drops; null = each event's default. */
    eventLeadDays: z.number().int().min(EVENT_LEAD_DAYS.min).max(EVENT_LEAD_DAYS.max).nullable().default(null),
    /** Products this template is meant for (always chosen: a template is made for its products). */
    productIds: z.array(z.uuid()).min(1, 'Choose the products this template is for').max(CUSTOM_TEMPLATE_LIMITS.products),
    aspectRatio: z.string().regex(/^\d{1,2}:\d{1,2}$/),
    /** Add Ellie's general quality negatives (blurry, warped product, watermarks…) to the template's own. */
    standardNegatives: z.boolean(),
    /** Keep product, faces and text out of the zones where TikTok draws its buttons and caption. */
    safeArea: z.boolean(),
  })
  .superRefine((input, ctx) => {
    if (input.format === 'image' && input.positivePrompt.length < CUSTOM_TEMPLATE_LIMITS.minPositivePrompt) {
      ctx.addIssue({ code: 'custom', path: ['positivePrompt'], message: 'Write the prompt (at least a sentence)' });
    }
    if (input.format === 'carousel') {
      if (input.slides.length < CUSTOM_TEMPLATE_LIMITS.minSlides) ctx.addIssue({ code: 'custom', path: ['slides'], message: `A carousel has at least ${CUSTOM_TEMPLATE_LIMITS.minSlides} slides` });
    }
    if (input.format === 'image' && input.slides.length > 0) ctx.addIssue({ code: 'custom', path: ['slides'], message: 'Only a carousel has slides' });
    for (const category of SCENE_CATEGORIES) {
      const link = input.scene[category];
      if (!link) continue;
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
  format: CustomTemplateFormat;
  /** Carousels: how many slides (images) one run makes; 1 for an image. */
  slides: number;
  /** The prompt places a person (`{person}`): the Studio may attach an avatar. */
  person: boolean;
  /** Preset keys the Studio may offer per linked category. */
  allowed: Partial<Record<SceneCategory, string[]>>;
  /** null = every product (only templates saved before products became required, until they're saved again). */
  productIds: string[] | null;
  /** Commercial events (empty = always) and the template's own lead time (null = each event's default). */
  events: string[];
  eventLeadDays: number | null;
}

/** The declarative config the Prompt Engine and the Studio work with (pure). */
export function customTemplateConfig(
  template: Pick<CustomTemplateDto, 'id' | 'revision' | 'name' | 'description' | 'positivePrompt' | 'slides' | 'scene' | 'aspectRatio' | 'standardNegatives'>,
): TemplateConfig {
  const person = usesPerson(template);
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
    // Only decides whether an avatar can be attached: for a custom template the prompt describes
    // the image either way (CustomTemplateLayer), Ellie adds no person or "product alone" of her own.
    subject: person ? 'person-with-product' : 'product-only',
    acceptsAvatar: person,
    defaults,
    overridable: linked,
    negativePresets: template.standardNegatives ? ['general'] : [],
    variation: {},
    recommendedAspectRatio: template.aspectRatio,
    sortOrder: 0,
    listed: true,
  };
}

export function customTemplateRules(
  template: Pick<CustomTemplateDto, 'scene' | 'productIds' | 'format' | 'slides' | 'positivePrompt' | 'events' | 'eventLeadDays'>,
): CustomTemplateRules {
  const allowed: Partial<Record<SceneCategory, string[]>> = {};
  for (const category of SCENE_CATEGORIES) {
    const link = template.scene[category];
    if (link) allowed[category] = link.allowed;
  }
  return {
    format: template.format,
    slides: template.format === 'carousel' ? template.slides.length : 1,
    person: usesPerson(template),
    allowed,
    // Empty = an old template saved with "every product" (null in the database).
    productIds: template.productIds.length > 0 ? template.productIds : null,
    events: template.events,
    eventLeadDays: template.eventLeadDays,
  };
}

/** What a generation asks of a custom template (checked by `customTemplateProblem`). */
export interface CustomTemplateRequest {
  /** Ellie's text on the image (headline, CTA, price…); a custom template's prompt carries its own words. */
  text: boolean;
  overrides: Partial<Record<SceneCategory, string | undefined>>;
  productIds: readonly string[];
}

/**
 * Why a request doesn't fit a custom template's rules, or null when it fits. Pure: the Studio
 * hides what isn't allowed, the API refuses it with this message.
 */
export function customTemplateProblem(rules: CustomTemplateRules, request: CustomTemplateRequest): string | null {
  if (request.text) return 'Write the text on the image into the template’s prompt';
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
  /** The user's master prompt, placeholders not yet filled in. Carousels: `slides` in order, `positive` = what they share. */
  prompt: { positive: string; negative: string; slides: string[] };
  rules: CustomTemplateRules;
  safeArea: boolean;
  copy: TemplateCopy;
}

/** A template as Daily Drops sees it: enough to pick products, count images and write the post copy. */
export interface CustomTemplateSummary {
  templateId: string;
  name: string;
  rules: CustomTemplateRules;
  copy: TemplateCopy;
}

/** Fills {product}, {name} and {brand} in a fixed caption (the image prompt has its own placeholders). */
export function fillCaption(caption: string, product: { name: string; brand: string }): string {
  const name = product.name.trim();
  const brand = product.brand.trim();
  const values: Record<string, string> = { product: [brand, name].filter(Boolean).join(' '), name, brand };
  return caption.replace(/\{\s*([a-z]+)\s*\}/gi, (whole, key: string) => values[key.toLowerCase()] ?? whole).trim();
}

/** Port for the generation module: the user's own template by its `custom-<uuid>` id. */
export interface CustomTemplateSource {
  getForGeneration(userId: string, templateId: string): Promise<CustomTemplateForGeneration | null>;
  /** The user's live templates (Daily Drops), newest first; links to switched-off presets left out. */
  summaries(userId: string): Promise<CustomTemplateSummary[]>;
}

export const CUSTOM_TEMPLATE_SOURCE = Symbol('CUSTOM_TEMPLATE_SOURCE');

export const CUSTOM_TEMPLATES_API = '/api/templates/custom';
export const CUSTOM_TEMPLATES_QUERY_KEY = ['templates', 'custom'] as const;
