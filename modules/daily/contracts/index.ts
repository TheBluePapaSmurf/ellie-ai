import { z } from 'zod';
import { Delivery } from '@ellie/mod-models/contracts';
import { CarouselLanguage, Offer, POST_TEMPLATE_IDS } from '@ellie/mod-prompt-engine/contracts';
import { CUSTOM_TEMPLATE_LIMITS, customTemplateRowId } from '@ellie/mod-templates/contracts';
import type { DailyStartBy } from './extension';

export * from './extension';

/** Public contract of the daily module (Daily Drops). */

/**
 * Templates Daily Drops rotate through, in this order: the seven post templates (2–3 slides, text
 * set by Ellie's editor; user decision 2026-12-08). Older drops may still hold the previous ids
 * (product-only, person-with-product, whatsapp-chat, product-carousel) as history.
 */
export const DAILY_TEMPLATES = POST_TEMPLATE_IDS;
export type DailyTemplateId = (typeof DAILY_TEMPLATES)[number];

export const MAX_DAILY_PRODUCTS = 50;

/**
 * Which templates a drop uses: Ellie's post templates (`templates`), or the user's own
 * (`customTemplates`, `custom-<uuid>` ids). Own templates bring their products: a drop only
 * picks products one of the chosen templates is meant for.
 */
export const DailyTemplateSource = z.enum(['standard', 'custom']);
export type DailyTemplateSource = z.infer<typeof DailyTemplateSource>;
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
  templates: z.array(z.enum(DAILY_TEMPLATES)).refine((list) => new Set(list).size === list.length, 'Each template once'),
  templateSource: DailyTemplateSource.default('standard'),
  customTemplates: z
    .array(z.string().refine((id) => customTemplateRowId(id) !== null, 'Choose one of your own templates'))
    .max(CUSTOM_TEMPLATE_LIMITS.perUser)
    .refine((list) => new Set(list).size === list.length, 'Each template once')
    .default([]),
  /** Absent = keep. "hour" switches back from the extension to the scheduled hour. */
  startBy: z.enum(['hour', 'extension']).optional(),
  /**
   * Absent = keep. batch ("Economy") = the provider's batch prices, about half, ready minutes to a few
   * hours later; direct ("Fast") = made at once at the full price. Same model, same images.
   */
  delivery: Delivery.optional(),
}).superRefine((input, ctx) => {
  if (input.templateSource === 'standard' && input.templates.length === 0) ctx.addIssue({ code: 'custom', path: ['templates'], message: 'Choose at least one template' });
  if (input.templateSource === 'custom' && input.customTemplates.length === 0) ctx.addIssue({ code: 'custom', path: ['customTemplates'], message: 'Choose at least one of your templates' });
});
export type DailyScheduleInput = z.infer<typeof DailyScheduleInput>;

export interface DailyScheduleDto extends DailyScheduleInput {
  /** False until the user saved settings once (the form then shows defaults). */
  saved: boolean;
  startBy: DailyStartBy;
  delivery: Delivery;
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
  /** The user's own template's name (custom-<uuid> ids); null for Ellie's templates. */
  templateName: string | null;
  status: DailyEntryStatus;
  /** Generation progress: queued | running | completed | partially_failed | failed | cancelled. */
  jobStatus: string | null;
  error: string | null;
  caption: string | null;
  hashtags: string[];
  /** One image, or the slides of a post/carousel (in order). Empty while generating. */
  images: DailyImageDto[];
  /** Images this entry makes when complete (a post's slide count; 1 for a single photo). */
  expectedImages: number;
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
  /** Custom plan: about what the drop costs in euros (estimate per image); null on credits. */
  eur: number | null;
  available: number;
  /** Whether the drop can be paid now (credits, or the custom plan's monthly cap). */
  affordable: boolean;
  /** `custom`: pay-as-you-go plan, billed at cost (credits/available don't apply). */
  funding: 'credits' | 'custom';
  /** False when today's drop already exists. */
  canRunToday: boolean;
}

/** "Clear today's drop": whether there was anything to clear, and how many images were deleted. */
export interface DailyClearDto {
  cleared: boolean;
  images: number;
}

/**
 * True while a drop is still being made: an entry is waiting for its job, or a requested job is
 * still generating. Shared by the feed (polling) and the TikTok scheduler. Captions are written
 * while planning (before the jobs start): one still missing once the drop generates never comes
 * (the copywriter is best effort), so it must not keep the drop "in progress" forever.
 */
export function dropInProgress(run: Pick<DailyRunDto, 'status' | 'entries'>): boolean {
  if (run.status === 'planning') return true;
  return run.entries.some(entryInProgress);
}

/** An entry still waiting for its job, or whose job is still generating. */
export function entryInProgress(e: Pick<DailyEntryDto, 'status' | 'jobStatus'>): boolean {
  return e.status === 'pending' || (e.status === 'queued' && (e.jobStatus === 'queued' || e.jobStatus === 'running'));
}

export const DAILY_API = '/api/daily';

// ---- Posts for scheduling (post-scheduler module) ----

export interface DailyPostImage {
  /** Short-lived signed URL of the version shown to the user (with overlay text when there is one). */
  url: string;
  contentType: string;
  width: number;
  height: number;
}

/** A finished post of a drop: every image (slides in order), caption and hashtags. */
export interface DailyPost {
  entryId: string;
  productId: string;
  productName: string;
  /** TikTok Shop product id of the product, or null (scheduled without a product link). */
  tiktokProductId: string | null;
  templateId: string;
  caption: string;
  hashtags: string[];
  images: DailyPostImage[];
}

/** A drop that is completely made, ready to be scheduled. */
export interface CompleteDailyDrop {
  runId: string;
  runDate: string;
  /** IANA time zone of the user's Daily Drop settings. */
  timezone: string;
  expiresAt: Date;
  /** Posts with every image and a caption, in drop order. */
  posts: DailyPost[];
  /** Entries that can't be posted (failed, skipped, or a carousel with a missing slide). */
  unusable: { entryId: string; productName: string; reason: string }[];
  /** Posts still being made (only with `partial`; 0 for a complete drop). */
  inProgress: number;
}

/**
 * Port for other modules (post-scheduler): the user's current drop, only once it is complete.
 * With `runId`: that drop instead (an older one that hasn't expired, so its posts can still be
 * finished after the next day's drop started).
 * With `partial`: also a drop that is still generating; posts that are still being made are left
 * out (neither in `posts` nor in `unusable`), so they can be added later.
 */
export interface DailyPosts {
  completeDrop(userId: string, runId?: string, options?: { partial?: boolean }): Promise<CompleteDailyDrop | null>;
}

export const DAILY_POSTS = Symbol('DAILY_POSTS');

/** Outbox / queue topic for daily work. */
export const DAILY_TOPIC = 'daily';
export type DailyJob = { type: 'run'; userId: string; runDate: string; manual?: boolean };

// ---- Access (admins and custom-plan customers) ----

export const DAILY_ACCESS_API = '/api/daily/access';

export interface DailyAccessDto {
  allowed: boolean;
}
