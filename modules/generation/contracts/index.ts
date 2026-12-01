import { z } from 'zod';

/** Public contract of the generation module. */

export const ItemStatus = z.enum([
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

/** Settings shared by single and bulk generation. */
const GenerationSettings = z.object({
  templateId: z.string().min(1),
  modelKey: z.string().min(1),
  quality: z.string().min(1),
  aspectRatio: z.string().min(1),
  text: z.object({
    mode: z.enum(['none', 'in-model', 'overlay']),
    content: z
      .object({
        headline: z.string().trim().max(40).optional(),
        price: z.string().trim().max(12).optional(),
        cta: z.string().trim().max(24).optional(),
      })
      .optional(),
  }),
  overrides: sceneKeys.optional(),
  /** Saved avatar for "person with product" (optional). */
  avatarId: z.uuid().optional(),
});
export type GenerationSettings = z.infer<typeof GenerationSettings>;

export const CreateGenerationInput = GenerationSettings.extend({
  productId: z.uuid('Choose a product'),
  count: z.number().int().min(1).max(MAX_SINGLE_COUNT),
});
export type CreateGenerationInput = z.infer<typeof CreateGenerationInput>;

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
});
export type CreateBulkGenerationInput = z.infer<typeof CreateBulkGenerationInput>;

export interface GeneratedImageDto {
  assetId: string;
  width: number;
  height: number;
  thumbUrl: string;
  previewUrl: string;
  url: string;
}

export interface GenerationItemDto {
  id: string;
  index: number;
  productId: string | null;
  status: ItemStatus;
  error: { code: string; message: string } | null;
  image: GeneratedImageDto | null;
}

export interface GenerationJobDto {
  id: string;
  type: 'single' | 'bulk';
  status: JobStatus;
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
  name: string;
  /** Avatar preset keys per attribute group. */
  attributes: Record<string, string>;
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
  attributes: Record<string, string>;
  modelKey: string;
  quality: string;
}

/** Lets other modules start generations through the regular pipeline (credits, outbox, recovery). */
export interface GenerationRequester {
  requestAvatarPortrait(request: AvatarPortraitRequest): Promise<{ jobId: string; creditCost: number }>;
}

export const GENERATION_REQUESTER = Symbol('GENERATION_REQUESTER');

export interface GenerationItemFinished {
  userId: string;
  jobId: string;
  itemId: string;
  purpose: 'content' | 'avatar';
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
