import { z } from 'zod';
import { CarouselLanguage, Offer } from '@ellie/mod-prompt-engine/contracts';

/** Public contract of the daily module (Daily Drops). */

/** Templates Daily Drops rotate through, in this order. */
export const DAILY_TEMPLATES = ['product-only', 'person-with-product', 'whatsapp-status', 'product-carousel'] as const;
export type DailyTemplateId = (typeof DAILY_TEMPLATES)[number];

export const MAX_DAILY_PRODUCTS = 50;
/** Images (and captions) are deleted this long after the drop started. */
export const DAILY_LIFETIME_MS = 24 * 60 * 60 * 1000;

const timezone = z.string().refine((tz) => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}, 'Choose a valid time zone');

export const DailyScheduleInput = z.object({
  enabled: z.boolean(),
  productCount: z.number().int().min(1).max(MAX_DAILY_PRODUCTS, `At most ${MAX_DAILY_PRODUCTS} products a day`),
  runHour: z.number().int().min(0).max(23),
  timezone,
  modelKey: z.string().min(1, 'Choose a model'),
  language: CarouselLanguage,
  avatarId: z.uuid().nullable(),
  templates: z
    .array(z.enum(DAILY_TEMPLATES))
    .min(1, 'Choose at least one template')
    .refine((list) => new Set(list).size === list.length, 'Each template once'),
});
export type DailyScheduleInput = z.infer<typeof DailyScheduleInput>;

export interface DailyScheduleDto extends DailyScheduleInput {
  /** False until the user saved settings once (the form then shows defaults). */
  saved: boolean;
}

export const DailyPinInput = z.object({
  productId: z.uuid('Choose a product'),
  /** A deal for this product in the next drop (e.g. it's on sale). */
  offer: Offer.nullable().optional(),
});
export type DailyPinInput = z.infer<typeof DailyPinInput>;

export interface DailyPinDto {
  id: string;
  productId: string;
  offer: Offer | null;
}

export type DailyRunStatus = 'planning' | 'generating' | 'skipped' | 'expired';
/** pending = job not requested yet; queued = its generation job exists; failed / skipped = no job. */
export type DailyEntryStatus = 'pending' | 'queued' | 'failed' | 'skipped';

export interface DailyImageDto {
  assetId: string;
  thumbUrl: string;
  previewUrl: string;
  width: number;
  height: number;
}

export interface DailyEntryDto {
  id: string;
  productId: string;
  productName: string;
  templateId: string;
  status: DailyEntryStatus;
  /** Generation progress: queued | running | completed | partially_failed | failed | cancelled. */
  jobStatus: string | null;
  error: string | null;
  caption: string | null;
  hashtags: string[];
  /** One image, or three slides for a carousel (in order). Empty while generating. */
  images: DailyImageDto[];
}

export interface DailyRunDto {
  id: string;
  runDate: string;
  status: DailyRunStatus;
  skipReason: string | null;
  creditCost: number;
  createdAt: string;
  expiresAt: string;
  entries: DailyEntryDto[];
}

/** The current drop (null when there is none, or it has expired). */
export interface DailyTodayDto {
  run: DailyRunDto | null;
}

/** What a drop would cost now (first step of "Run now"; also shown next to the settings). */
export interface DailyPreviewDto {
  products: number;
  images: number;
  credits: number;
  available: number;
  /** Whether the drop can be paid now (credits, or the custom plan's monthly cap). */
  affordable: boolean;
  /** `custom`: pay-as-you-go plan, billed at cost (credits/available don't apply). */
  funding: 'credits' | 'custom';
  /** False when today's drop already exists. */
  canRunToday: boolean;
}

export const DAILY_API = '/api/daily';

/** Outbox / queue topic for daily work. */
export const DAILY_TOPIC = 'daily';
export type DailyJob = { type: 'run'; userId: string; runDate: string; manual?: boolean };
