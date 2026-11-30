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

export const CreateGenerationInput = z.object({
  templateId: z.string().min(1),
  productId: z.uuid('Choose a product'),
  modelKey: z.string().min(1),
  quality: z.string().min(1),
  aspectRatio: z.string().min(1),
  count: z.number().int().min(1).max(MAX_SINGLE_COUNT),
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
});
export type CreateGenerationInput = z.infer<typeof CreateGenerationInput>;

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
  status: ItemStatus;
  error: { code: string; message: string } | null;
  image: GeneratedImageDto | null;
}

export interface GenerationJobDto {
  id: string;
  status: JobStatus;
  templateId: string;
  modelKey: string;
  productId: string;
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
