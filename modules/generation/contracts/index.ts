import { z } from 'zod';
import { Delivery } from '@ellie/mod-models/contracts';
import {
  CarouselLanguage,
  CarouselPlan,
  ChatScript,
  MAX_REVISION_INSTRUCTION,
  Offer,
  PostAngle,
  PostPlan,
  PostSlideCount,
  PostTemplateId,
  ProductAudience,
  ProductShot,
  SlideTextMode,
  TextSettings,
  type PostOverlay,
} from '@ellie/mod-prompt-engine/contracts';
import type { AvatarAttributeValues } from '@ellie/mod-prompt-library/contracts';

/** Public contract of the generation module. */

export const ItemStatus = z.enum([
  /** Waiting for another item first (carousel slides 2–3 wait for slide 1). No outbox message yet. */
  'blocked',
  'queued',
  'dispatching',
  'provider_pending',
  'storing',
  'succeeded',
  'failed',
  'cancelled',
]);
export type ItemStatus = z.infer<typeof ItemStatus>;

export const JobStatus = z.enum(['queued', 'running', 'completed', 'partially_failed', 'failed', 'cancelled']);
export type JobStatus = z.infer<typeof JobStatus>;

export const MAX_SINGLE_COUNT = 4;

const sceneKeys = z
  .object({
    styles: z.string(),
    lighting: z.string(),
    camera: z.string(),
    lenses: z.string(),
    composition: z.string(),
    environments: z.string(),
    poses: z.string(),
  })
  .partial();

export const MAX_PROMPT_LENGTH = 1000;

/** Voice prompts: about two minutes of compressed speech. */
export const MAX_VOICE_BYTES = 4 * 1024 * 1024;
export const MAX_VOICE_SECONDS = 120;
export interface TranscriptionDto {
  text: string;
}

/** Settings shared by single and bulk generation. */
const GenerationSettings = z.object({
  templateId: z.string().min(1),
  modelKey: z.string().min(1),
  quality: z.string().min(1),
  aspectRatio: z.string().min(1),
  /** Text on the image, incl. price/deal (validated by the Prompt Engine's schema). */
  text: TextSettings,
  overrides: sceneKeys.optional(),
  /** The user's own description from the Studio prompt box (optional). */
  prompt: z.string().trim().max(MAX_PROMPT_LENGTH, `Keep the description under ${MAX_PROMPT_LENGTH} characters`).optional(),
  /** Saved avatar for "person with product" (optional). */
  avatarId: z.uuid().optional(),
  /** Required when the avatar is the user's own: "this avatar is me" (stored with the job). */
  selfConsent: z.literal(true).optional(),
});
export type GenerationSettings = z.infer<typeof GenerationSettings>;

export const CreateGenerationInput = GenerationSettings.extend({
  productId: z.uuid('Choose a product'),
  count: z.number().int().min(1).max(MAX_SINGLE_COUNT),
});
export type CreateGenerationInput = z.infer<typeof CreateGenerationInput>;

// ---- Test runs of the user's own templates ----

/**
 * "Test this template" on its own page: one run with one product, without the Studio. An image
 * template makes `count` images, a carousel template one image per slide. No text on the image
 * (a carousel's slides carry what their prompts say); the template's own format.
 */
export const CreateTemplateTestInput = z.object({
  /** `custom-<uuid>`. */
  templateId: z.string().min(1),
  productId: z.uuid('Choose a product'),
  modelKey: z.string().min(1, 'Choose a model'),
  count: z.number().int().min(1).max(MAX_SINGLE_COUNT).default(1),
  overrides: sceneKeys.optional(),
  avatarId: z.uuid().optional(),
  /** Required when the avatar is the user's own: "this avatar is me". */
  selfConsent: z.literal(true).optional(),
});
export type CreateTemplateTestInput = z.infer<typeof CreateTemplateTestInput>;

export const TEMPLATE_TEST_API = '/api/generations/template-test';

// ---- Carousels ----

/** Step 1: let the AI plan the carousel (free, a few seconds; nothing is stored). */
export const PlanCarouselInput = z.object({
  productId: z.uuid('Choose a product'),
  language: CarouselLanguage,
  /** Optional direction from the prompt box (occasion, audience…). */
  direction: z.string().trim().max(500).optional(),
  avatarId: z.uuid().optional(),
  /** Price offer the last slide will show; the planner writes the copy around it. */
  offer: Offer.optional(),
});
export type PlanCarouselInput = z.infer<typeof PlanCarouselInput>;

/** Step 2: generate the three slides from the (possibly edited) plan. */
export const CreateCarouselInput = z.object({
  productId: z.uuid('Choose a product'),
  plan: CarouselPlan,
  avatarId: z.uuid().optional(),
  modelKey: z.string().min(1),
  aspectRatio: z.string().min(1),
  overrides: z.object({ styles: z.string(), lighting: z.string() }).partial().optional(),
  /** Price offer shown on the last (conversion) slide, resolved against the product's standard price. */
  offer: Offer.optional(),
  /** Required when the avatar is the user's own: "this avatar is me". */
  selfConsent: z.literal(true).optional(),
  /** batch = half price, can take up to 24 hours. */
  delivery: Delivery.default('direct'),
  /** overlay = Ellie's editor sets the copy on a text-free image (crisp, editable); in-model = the image model paints it. */
  textMode: SlideTextMode.default('overlay'),
});
export type CreateCarouselInput = z.infer<typeof CreateCarouselInput>;

export const CAROUSELS_API = '/api/carousels';

// ---- WhatsApp chats ----

/** Step 1: let the AI write the conversation (free, a few seconds; nothing is stored). */
export const PlanChatInput = z.object({
  productId: z.uuid('Choose a product'),
  language: CarouselLanguage,
  /** Optional direction from the prompt box (who the friends are, what the friend notices…). */
  direction: z.string().trim().max(500).optional(),
  /** Price offer the product card shows; the chat may mention it. */
  offer: Offer.optional(),
});
export type PlanChatInput = z.infer<typeof PlanChatInput>;

/** Step 2: draw the (possibly edited) conversation as a WhatsApp-style screenshot. */
export const CreateChatInput = z.object({
  productId: z.uuid('Choose a product'),
  script: ChatScript,
  modelKey: z.string().min(1),
  aspectRatio: z.string().min(1),
  /** Price offer on the product card, resolved against the product's standard price. */
  offer: Offer.optional(),
  /** Versions of the same chat (the image model may spell a word wrong in one of them). */
  count: z.number().int().min(1).max(MAX_SINGLE_COUNT),
});
export type CreateChatInput = z.infer<typeof CreateChatInput>;

export const CHATS_API = '/api/chats';

// ---- Posts (the seven post templates: 2 or 3 slides) ----

/** What the code chose for a post (template, slides, product shot, hook angle; WhatsApp variant A = 2 slides, B = 3). */
export const PostChoiceSchema = z
  .object({
    templateId: PostTemplateId,
    slideCount: PostSlideCount,
    productShot: ProductShot,
    variant: z.enum(['A', 'B']).nullable(),
    /** Who the product is for (the person using or wearing it matches); absent = anyone. */
    audience: ProductAudience.nullable().optional(),
    /** The hook's story angle (`TEMPLATE_ANGLES`); absent/null = the template's own concept. */
    angle: PostAngle.nullable().optional(),
    /** Underwear or swimwear: shot "display", never worn on any slide. */
    intimate: z.boolean().optional(),
  })
  .refine((c) => (c.templateId === 'whatsapp' ? c.variant === (c.slideCount === 2 ? 'A' : 'B') : c.variant === null), 'WhatsApp uses variant A for 2 slides and B for 3');

/** Step 1: the code chooses (unless the user did), the text model writes the post (free, nothing stored). */
export const PlanPostInput = z.object({
  productId: z.uuid('Choose a product'),
  language: CarouselLanguage,
  /** Empty = "Automatic": an equal chance among the active templates (never the product's previous one). */
  templateId: PostTemplateId.optional(),
  slideCount: PostSlideCount.optional(),
  productShot: ProductShot.optional(),
  /** Empty = Ellie picks an angle that fits the template (never the product's previous one). */
  angle: PostAngle.optional(),
  direction: z.string().trim().max(500).optional(),
  avatarId: z.uuid().optional(),
  /** Overrides the product's own offer for this post. */
  offer: Offer.optional(),
});
export type PlanPostInput = z.infer<typeof PlanPostInput>;

export interface PostPlanDto {
  choice: z.infer<typeof PostChoiceSchema>;
  plan: PostPlan;
  language: CarouselLanguage;
  /** The offer the post was written with (the Studio sends it back with step 2). */
  offer: Offer | null;
}

/** Step 2: generate the slides of an approved post. */
export const CreatePostInput = z.object({
  productId: z.uuid('Choose a product'),
  choice: PostChoiceSchema,
  plan: PostPlan,
  language: CarouselLanguage,
  avatarId: z.uuid().optional(),
  modelKey: z.string().min(1),
  offer: Offer.optional(),
  selfConsent: z.literal(true).optional(),
  delivery: Delivery.default('direct'),
});
export type CreatePostInput = z.infer<typeof CreatePostInput>;

/** Post templates switched on in the prompt library (Admin → Presets → post-templates). */
export interface PostTemplateDto {
  id: z.infer<typeof PostTemplateId>;
  name: string;
}

export const MAX_POST_BATCH_TOTAL = 50;
export const MAX_POST_BATCH_PER_PRODUCT = 20;
export const MAX_POST_BATCH_PRODUCTS = 20;

/** Bulk posts: several posts per product, planned one after the other by the worker. */
export const CreatePostBatchInput = z.object({
  products: z
    .array(z.object({ productId: z.uuid(), posts: z.number().int().min(1).max(MAX_POST_BATCH_PER_PRODUCT) }))
    .min(1, 'Choose at least one product')
    .max(MAX_POST_BATCH_PRODUCTS, `Choose at most ${MAX_POST_BATCH_PRODUCTS} products`)
    .refine((lines) => new Set(lines.map((l) => l.productId)).size === lines.length, 'Each product can be listed once')
    .refine((lines) => lines.reduce((sum, l) => sum + l.posts, 0) <= MAX_POST_BATCH_TOTAL, `A batch can have at most ${MAX_POST_BATCH_TOTAL} posts`),
  language: CarouselLanguage,
  /** Empty = every active template. */
  templateIds: z.array(PostTemplateId).max(7).optional(),
  modelKey: z.string().min(1),
  avatarId: z.uuid().optional(),
  selfConsent: z.literal(true).optional(),
  direction: z.string().trim().max(500).optional(),
  delivery: Delivery.default('direct'),
});
export type CreatePostBatchInput = z.infer<typeof CreatePostBatchInput>;

export interface PostBatchDto {
  id: string;
  /** queued | running | completed | failed */
  status: 'queued' | 'running' | 'completed' | 'failed';
  total: number;
  created: number;
  failed: number;
  /** Per failed post: which product and why (a failed post never stops the rest). */
  errors: { productId: string; message: string }[];
  jobIds: string[];
  createdAt: string;
}

/** Credits a post would cost (chat slides are drawn by Ellie: free). */
export interface PostCostDto {
  creditCost: number;
  images: number;
}

export const POSTS_API = '/api/posts';
/** Outbox / queue topic for bulk post batches (planned by the worker). */
export const POST_BATCH_TOPIC = 'post-batch';

/** Draws a post slide Ellie makes herself (the chat screen). Implemented by the editor module. */
export interface PostSlideRenderer {
  /** `photo`: the picture the image model made for the chat's attachment (shown as a shared photo). */
  renderChat(input: { overlay: PostOverlay; width: number; height: number; photo?: Buffer }): Promise<{ mimeType: string; data: Buffer }>;
}
export const POST_SLIDE_RENDERER = Symbol('POST_SLIDE_RENDERER');

/** Sets a post slide's copy on its stored image (texts, icons, call to action, arrows, offer label). Implemented by the editor module. */
export interface PostOverlayApplier {
  /** Returns how much of the faces/product the text still covers (null = not measured), whether that is more than allowed, and how many texts were left out for it. */
  applyPostOverlay(input: { userId: string; assetId: string; aspectRatio: string; overlay: PostOverlay; focus?: { label?: string; x: number; y: number; w: number; h: number }[]; palette?: { primary: string; secondary: string; accent: string; text: string; background: string } }): Promise<{ coverage: { head: number; product: number; largeProduct: number } | null; covered: boolean; dropped: number } | null>;
}
export const POST_OVERLAY_APPLIER = Symbol('POST_OVERLAY_APPLIER');

/** "Write a headline for me": the AI suggests problem-question headlines from the product (free, nothing stored). */
export const SuggestHeadlinesInput = z.object({
  productId: z.uuid('Choose a product'),
  language: CarouselLanguage,
});
export type SuggestHeadlinesInput = z.infer<typeof SuggestHeadlinesInput>;
export interface HeadlineSuggestionsDto {
  headlines: string[];
}
export const HEADLINES_API = '/api/copy/headlines';

export const MAX_BULK_TOTAL = 200;
export const MAX_BULK_PRODUCTS = 20;
export const MAX_BULK_PER_PRODUCT = 50;

/** Bulk: the same settings for several products, each with its own number of images. */
export const CreateBulkGenerationInput = GenerationSettings.extend({
  products: z
    .array(z.object({ productId: z.uuid(), count: z.number().int().min(1).max(MAX_BULK_PER_PRODUCT) }))
    .min(1, 'Choose at least one product')
    .max(MAX_BULK_PRODUCTS, `Choose at most ${MAX_BULK_PRODUCTS} products`)
    .refine((lines) => new Set(lines.map((l) => l.productId)).size === lines.length, 'Each product can be listed once')
    .refine((lines) => lines.reduce((sum, l) => sum + l.count, 0) <= MAX_BULK_TOTAL, `A batch can have at most ${MAX_BULK_TOTAL} images`),
  /** batch = half price, can take up to 24 hours. */
  delivery: Delivery.default('direct'),
});
export type CreateBulkGenerationInput = z.infer<typeof CreateBulkGenerationInput>;

export { Delivery };

// ---- Revisions ("Adjust" a finished image) ----

/** Free adjustments/regenerations per original image (its whole chain of versions). After that: none. */
export const FREE_REVISIONS_PER_IMAGE = 3;

export const CreateRevisionInput = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('regenerate'), selfConsent: z.literal(true).optional() }),
  z.object({
    mode: z.literal('adjust'),
    instruction: z
      .string()
      .trim()
      .min(1, 'Describe what should change')
      .max(MAX_REVISION_INSTRUCTION, `Keep the change under ${MAX_REVISION_INSTRUCTION} characters`),
    selfConsent: z.literal(true).optional(),
  }),
]);
export type CreateRevisionInput = z.infer<typeof CreateRevisionInput>;
export type RevisionMode = CreateRevisionInput['mode'];

export interface GeneratedImageDto {
  assetId: string;
  width: number;
  height: number;
  thumbUrl: string;
  previewUrl: string;
  url: string;
}

/** One adjusted/regenerated version of an image (oldest first). */
export interface GenerationVersionDto {
  id: string;
  mode: RevisionMode;
  /** The user's instruction (adjust). */
  note: string | null;
  status: ItemStatus;
  error: { code: string; message: string } | null;
  image: GeneratedImageDto | null;
}

export interface GenerationItemDto {
  id: string;
  index: number;
  productId: string | null;
  status: ItemStatus;
  error: { code: string; message: string } | null;
  image: GeneratedImageDto | null;
  /** Adjusted/regenerated versions of this image, oldest first. */
  versions: GenerationVersionDto[];
  /** Free revisions still available for this image (0 = none left). */
  revisionsLeft: number;
}

export interface GenerationJobDto {
  id: string;
  type: 'single' | 'bulk' | 'carousel' | 'chat' | 'post';
  status: JobStatus;
  delivery: Delivery;
  /** The job used the user's own avatar: adjusting it needs "This avatar is me" again. */
  needsSelfConsent: boolean;
  templateId: string;
  modelKey: string;
  productId: string | null;
  aspectRatio: string;
  /** Held up front (estimate). */
  creditCost: number;
  /** What it really cost so far: credits of finished images; euros billed on a custom plan (null = not billed in euros). */
  spent: { credits: number; eur: number | null };
  createdAt: string;
  items: GenerationItemDto[];
  /** Post templates: which template, how many slides, the hook and the caption (item index = slide). */
  post?: { templateId: z.infer<typeof PostTemplateId>; slideCount: number; hook: string; caption: string; hashtags: string[] };
}

/** Server-sent events on /api/generations/:id/events. Every event carries current DB state. */
export type GenerationEvent =
  | { type: 'snapshot'; job: GenerationJobDto }
  | { type: 'item'; jobId: string; item: GenerationItemDto }
  | { type: 'job'; jobId: string; status: JobStatus };

export const GENERATIONS_API = '/api/generations';
/** Queue / outbox topic for item processing. */
export const GENERATION_TOPIC = 'generation';
/** Redis pub/sub channel per user for progress notifications. */
export const generationChannel = (userId: string) => `gen:events:${userId}`;

// ---------- Ports (declared by generation, implemented by other modules) ----------

/** What generation needs from a saved avatar. Implemented by the avatars module. */
export interface AvatarForGeneration {
  id: string;
  /** self = the user, from their own photos (needs `selfConsent` and an identity-capable model). */
  kind: 'fictional' | 'self';
  name: string;
  /** Self avatars: extra description in the user's words. */
  notes: string | null;
  /** Self avatars: the user's photos, main photo first (identity references). */
  photos: { imageId: string; storageKey: string; contentType: string }[];
  /** Avatar preset keys per attribute group. */
  attributes: AvatarAttributeValues;
  /** Identity portrait, once generated. */
  portrait: { imageId: string; storageKey: string; contentType: string } | null;
}

export interface AvatarSource {
  getForGeneration(userId: string, avatarId: string): Promise<AvatarForGeneration | null>;
}

export const AVATAR_SOURCE = Symbol('AVATAR_SOURCE');

export interface AvatarPortraitRequest {
  /** Chosen by the caller so it can record the job BEFORE it can possibly finish. */
  jobId: string;
  userId: string;
  avatarId: string;
  name: string;
  attributes: AvatarAttributeValues;
  /** Self avatars: the portrait is made from the user's own photos. */
  kind: 'fictional' | 'self';
  notes: string | null;
  photos: { imageId: string; storageKey: string; contentType: string }[];
  modelKey: string;
  quality: string;
}

/**
 * Why a job exists. `content` = made in the Studio; `avatar` = an identity portrait; `daily` = a
 * Daily Drop (its images are kept out of the library and deleted after 24 hours).
 */
export type GenerationPurpose = 'content' | 'avatar' | 'daily';

/** Daily Drops: one image per product, the same template for all of them (one job). */
export interface DailyBatchRequest {
  /** Chosen by the caller so it can record the job before it can possibly finish. */
  jobId: string;
  userId: string;
  templateId: string;
  modelKey: string;
  /** Saved (fictional) avatar for person templates. */
  avatarId?: string;
  /** Text on the image, incl. a price or deal (resolved per product). */
  text: TextSettings;
  productIds: string[];
  /** Per product: its own on-image headline (written by the post copywriter). */
  headlines?: Record<string, string>;
  /** batch = the provider's batch prices (about half), ready later. Default direct. */
  delivery?: Delivery;
}

/** Daily Drops: a carousel for one product, planned by the text model first. */
export interface DailyCarouselRequest {
  jobId: string;
  userId: string;
  productId: string;
  modelKey: string;
  language: CarouselLanguage;
  avatarId?: string;
  offer?: Offer;
  delivery?: Delivery;
}

/**
 * Daily Drops: a fictional WhatsApp chat about one product, written by the text model first (the
 * same chat as the Studio's, without the review step) and drawn as a phone screenshot.
 */
export interface DailyChatRequest {
  jobId: string;
  userId: string;
  productId: string;
  modelKey: string;
  language: CarouselLanguage;
  offer?: Offer;
  delivery?: Delivery;
}

/**
 * Daily Drops: one post of a post template for one product. The code already chose the template;
 * the text model writes the post (used as is), then its slides are made.
 */
export interface DailyPostRequest {
  jobId: string;
  userId: string;
  productId: string;
  modelKey: string;
  language: CarouselLanguage;
  templateId: z.infer<typeof PostTemplateId>;
  /** Seed for the slide count and product shot (the same run always chooses the same). */
  seed: string;
  avatarId?: string;
  offer?: Offer;
  delivery?: Delivery;
}

/** What a Daily Drop post was written with (stored on the daily entry). */
export interface DailyPostResult {
  jobId: string;
  creditCost: number;
  hook: string;
  caption: string;
  hashtags: string[];
}

/** Post-template slides are portrait 9:16 (TikTok photo mode). */
export const POST_ASPECT_RATIO = '9:16';

/** Daily Drop chats are 3:4 too (user decision 2026-12-09: every Daily Drop image is 3:4). */
export const DAILY_CHAT_ASPECT_RATIO = '3:4';

/** Daily Drop images, posts (all slides) and carousel slides are portrait 3:4 when the model offers it. */
export const DAILY_ASPECT_RATIO = '3:4';

/** At most this many products in one Daily Drop job (Studio bulk allows fewer). */
export const MAX_DAILY_BATCH_PRODUCTS = 50;

/** Lets other modules start generations through the regular pipeline (credits, outbox, recovery). */
/**
 * Daily Drops with the user's own template: one image (its text rules decide the on-image text:
 * `headline`, the cart line and `offer` only where the template allows them) or one carousel
 * (one image per slide). The template's own aspect ratio when the model has it.
 */
export interface DailyCustomRequest {
  jobId: string;
  userId: string;
  productId: string;
  /** `custom-<uuid>`. */
  templateId: string;
  modelKey: string;
  language: CarouselLanguage;
  avatarId?: string;
  offer?: Offer;
  headline?: string;
  delivery?: Delivery;
}

export interface GenerationRequester {
  requestAvatarPortrait(request: AvatarPortraitRequest): Promise<{ jobId: string; creditCost: number }>;
  requestDailyBatch(request: DailyBatchRequest): Promise<{ jobId: string; creditCost: number }>;
  requestDailyCarousel(request: DailyCarouselRequest): Promise<{ jobId: string; creditCost: number }>;
  requestDailyChat(request: DailyChatRequest): Promise<{ jobId: string; creditCost: number }>;
  requestDailyPost(request: DailyPostRequest): Promise<DailyPostResult>;
  requestDailyCustom(request: DailyCustomRequest): Promise<{ jobId: string; creditCost: number }>;
  /** Post templates that are switched on (prompt library), in display order. */
  activePostTemplates(): Promise<z.infer<typeof PostTemplateId>[]>;
}

export const GENERATION_REQUESTER = Symbol('GENERATION_REQUESTER');

/** Read/cancel port for modules that started jobs through the requester (daily drops). Owner-scoped. */
export interface GenerationJobs {
  jobs(userId: string, jobIds: readonly string[]): Promise<GenerationJobDto[]>;
  /** Cancels items that haven't started and releases their credits; running items finish. */
  cancel(userId: string, jobId: string): Promise<unknown>;
}

export const GENERATION_JOBS = Symbol('GENERATION_JOBS');

export interface GenerationItemFinished {
  userId: string;
  jobId: string;
  itemId: string;
  purpose: GenerationPurpose;
  subjectId: string | null;
  status: 'succeeded' | 'failed';
  assetId: string | null;
}

/** Notified when an item reaches a final state (e.g. the avatars module stores its portrait). */
export interface GenerationCompletionListener {
  onItemFinished(event: GenerationItemFinished): Promise<void>;
}

// ---------- Admin stats (read port) ----------

export interface ModelUsageRow {
  modelKey: string;
  provider: string;
  attempts: number;
  succeeded: number;
  failed: number;
  /** Possibly billed by the provider without a result. */
  uncertain: number;
  avgDurationMs: number | null;
  p95DurationMs: number | null;
  inputTokens: number;
  outputTokens: number;
}

export interface DailyVolumeRow {
  day: string;
  succeeded: number;
  failed: number;
}

export interface GenerationStats {
  modelUsage(since: Date): Promise<ModelUsageRow[]>;
  dailyVolume(since: Date): Promise<DailyVolumeRow[]>;
  durations(since: Date): Promise<{ avgMs: number | null; p95Ms: number | null }>;
  errorCodes(since: Date): Promise<{ code: string; count: number }[]>;
  /** The tokens of each item's succeeded attempt (what the provider billed for the image the user got). */
  itemTokens(itemIds: readonly string[]): Promise<ItemTokensRow[]>;
}

export interface ItemTokensRow {
  itemId: string;
  modelKey: string;
  delivery: Delivery;
  /** Null when the provider reported no token counts for that attempt. */
  inputTokens: number | null;
  outputTokens: number | null;
}

export const GENERATION_STATS = Symbol('GENERATION_STATS');

// ---------- Usage report (account page: what was made and billed, per day of a month) ----------

/**
 * What an item was for. Revisions count as their own kind (free for credit users), avatar
 * portraits and Daily Drops by purpose, everything else by job type. Room for `video` later.
 */
export const USAGE_KINDS = ['single', 'bulk', 'post', 'carousel', 'chat', 'daily', 'avatar', 'revision'] as const;
export type UsageKind = (typeof USAGE_KINDS)[number];

/** A UTC calendar month, "2026-12". Days, caps and usage invoices all run in UTC. */
export const UsageMonth = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

export const UsageReportQuery = z.object({ month: UsageMonth.optional() });
export type UsageReportQuery = z.infer<typeof UsageReportQuery>;

/** Images made, what they cost and the provider tokens behind them. Failed images are never billed. */
export interface UsageFigures {
  /** Finished images (billed). */
  images: number;
  /** Failed for good (not billed). */
  failed: number;
  /** Still being made (billed when they succeed). */
  inProgress: number;
  /** Credits spent on finished images (credit funding). */
  credits: number;
  /** Euros billed for finished images, excl. VAT (custom plan). */
  eur: number;
  /** Tokens the image model used (input incl. reference photos, output), all attempts. */
  inputTokens: number;
  outputTokens: number;
  /** Finished images whose cost was estimated (the provider reported no token counts). */
  estimated: number;
}

export interface UsageKindRow extends UsageFigures {
  kind: UsageKind;
}

export interface UsageModelRow extends UsageFigures {
  modelKey: string;
  displayName: string;
  /** Position in the model registry (sortOrder), stable across months: charts colour a model by it. */
  order: number;
}

export interface UsageDayDto extends UsageFigures {
  /** UTC date, "2026-12-09". */
  day: string;
  byKind: UsageKindRow[];
  byModel: UsageModelRow[];
  /** Custom plans only: the day's booked cloud costs (absent = not booked or not a custom plan). */
  cloud?: UsageCloudDayDto;
}

/**
 * Custom plans pay production costs per kind: AI generation (the images' tokens) and cloud costs
 * (storage, downloads, compute time) per day, plus a fixed platform fee per month.
 */
export const COST_KINDS = ['ai', 'storage', 'egress', 'compute'] as const;
export type CostKind = (typeof COST_KINDS)[number];

/** A day's cloud usage and what it cost (€ excl. VAT). Storage is GiB held that day (GiB-days). */
export interface UsageCloudDayDto {
  storageGib: number;
  storageEur: number;
  egressGib: number;
  egressEur: number;
  computeMinutes: number;
  computeEur: number;
}

export interface UsageCostsDto {
  /** Images (captured charges) this month. */
  aiEur: number;
  storageEur: number;
  egressEur: number;
  computeEur: number;
  /** Storage + downloads + compute. */
  cloudEur: number;
  /** The month's platform fee; null = none booked. Prorated: `days` of `daysInMonth`. */
  platform: { eur: number; days: number; daysInMonth: number } | null;
  /** AI + cloud + platform fee (billed or booked). */
  totalEur: number;
  /** Images still being made (they count toward the cap). */
  heldEur: number;
  monthlyCapEur: number | null;
  /** Current month with a cap only: cap − (total + held), never below 0. */
  remainingEur: number | null;
}

export interface UsageReportDto {
  month: string;
  /** Every day of the month up to today (the whole month for past months), oldest first. */
  days: UsageDayDto[];
  totals: UsageFigures;
  byKind: UsageKindRow[];
  byModel: UsageModelRow[];
  /** Which money columns apply: credits, euros or both (a plan change within the month). */
  currencies: ('credits' | 'eur')[];
  /** Oldest month with activity (for the month picker); null = nothing made yet. */
  firstMonth: string | null;
  /** Custom plans (or a month with cloud costs/platform fee): costs per kind. Absent for credits. */
  costs?: UsageCostsDto;
}

export const USAGE_REPORT_API = '/api/usage';
export const usageReportQueryKey = (month: string | undefined) => ['usage', 'report', month ?? 'current'] as const;
