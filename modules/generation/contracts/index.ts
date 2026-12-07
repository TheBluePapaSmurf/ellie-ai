import { z } from 'zod';
import { Delivery } from '@ellie/mod-models/contracts';
import { CarouselLanguage, CarouselPlan, ChatScript, MAX_REVISION_INSTRUCTION, Offer, SlideTextMode, TextSettings } from '@ellie/mod-prompt-engine/contracts';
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
  type: 'single' | 'bulk' | 'carousel' | 'chat';
  status: JobStatus;
  delivery: Delivery;
  /** The job used the user's own avatar: adjusting it needs "This avatar is me" again. */
  needsSelfConsent: boolean;
  templateId: string;
  modelKey: string;
  productId: string | null;
  aspectRatio: string;
  creditCost: number;
  createdAt: string;
  items: GenerationItemDto[];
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
}

/** A chat is a phone screenshot: 9:16 when the model offers it. */
export const DAILY_CHAT_ASPECT_RATIO = '9:16';

/** Daily Drop images (and carousel slides) are portrait 3:4 when the model offers it. */
export const DAILY_ASPECT_RATIO = '3:4';

/** At most this many products in one Daily Drop job (Studio bulk allows fewer). */
export const MAX_DAILY_BATCH_PRODUCTS = 50;

/** Lets other modules start generations through the regular pipeline (credits, outbox, recovery). */
export interface GenerationRequester {
  requestAvatarPortrait(request: AvatarPortraitRequest): Promise<{ jobId: string; creditCost: number }>;
  requestDailyBatch(request: DailyBatchRequest): Promise<{ jobId: string; creditCost: number }>;
  requestDailyCarousel(request: DailyCarouselRequest): Promise<{ jobId: string; creditCost: number }>;
  requestDailyChat(request: DailyChatRequest): Promise<{ jobId: string; creditCost: number }>;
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
}

export const GENERATION_STATS = Symbol('GENERATION_STATS');
