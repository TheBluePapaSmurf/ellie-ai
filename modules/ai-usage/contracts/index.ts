import { z } from 'zod';
import type { Delivery, TokenUsage } from '@ellie/mod-models/contracts';

/**
 * Public contract of the ai-usage module: every AI call the provider bills (or may have billed) is
 * recorded once with its tokens and its cost, priced from the model's token rates (models
 * `params.costs`). Generation records image attempts; text and voice calls are recorded by the
 * metered adapters that wrap TEXT_MODELS / TRANSCRIBER, from the `meta` each caller passes.
 */

/** What a call was for. Images are one kind; text calls are named after their writer. */
export const AiCallKind = z.enum([
  'image',
  'headline',
  'carousel-plan',
  'chat-plan',
  'post-plan',
  'post-copy',
  'focus',
  'product-look',
  'product-name',
  'product-details',
  'brand-style',
  'transcription',
  'eval',
  'other',
]);
export type AiCallKind = z.infer<typeof AiCallKind>;

/**
 * succeeded: the provider answered (billed; also when our parsing then refused the answer).
 * uncertain: the request may have run and been billed (timeout after dispatch); priced as an estimate.
 * Calls the provider refused (errors before running) cost nothing and are not recorded.
 */
export type AiCallOutcome = 'succeeded' | 'uncertain';

export interface AiCallInput {
  /** Null for calls no user caused (evaluations, maintenance). */
  userId: string | null;
  kind: AiCallKind;
  modelKey: string;
  outcome: AiCallOutcome;
  /** Tokens as the provider reported them; missing counts → an estimate. */
  usage?: TokenUsage;
  /** Price list: batch = the provider's batch prices. Default direct. */
  delivery?: Delivery;
  /** Generation item the call made an image for. */
  itemId?: string;
  /** Generation attempt: recorded at most once per attempt (a redelivered job can't count twice). */
  attemptId?: string;
  aspectRatio?: string;
  quality?: string;
  referenceCount?: number;
}

export interface AiCallCost {
  /** USD at the provider (batch prices applied). */
  costUsd: number;
  /** The same in micro-euros (€ × 1e6) at the configured USD→EUR rate. */
  costMicroEur: number;
  /** True when no token counts were available: the recent average (or the model's typical call) was used. */
  estimated: boolean;
}

/** Port: record one billed AI call and get its cost back. */
export interface AiCallLog {
  record(call: AiCallInput): Promise<AiCallCost>;
}

export const AI_CALL_LOG = Symbol('AI_CALL_LOG');

/** Window of recent calls whose average stands in for a call without token counts. */
export const ESTIMATE_WINDOW_DAYS = 7;

/** The `meta` a caller passes with a text or voice call, so the metered adapter can record it. */
export function aiCallMeta(model: { key: string }, userId: string | null, kind: AiCallKind): { modelKey: string; userId: string | null; kind: AiCallKind } {
  return { modelKey: model.key, userId, kind };
}

/** The AI calls behind one generation item (every attempt the provider billed or may have billed). */
export interface ItemCallUsage {
  inputTokens: number;
  outputTokens: number;
  /** At least one call had no token counts and was priced at an estimate. */
  estimated: boolean;
}

/** What one user's AI calls cost on one UTC day (images, text and voice). */
export interface UserDayCost {
  userId: string;
  /** UTC date, "2026-12-09". */
  day: string;
  calls: number;
  estimatedCalls: number;
  costMicroEur: number;
}

/** Read port for the admin overview, the admin margin view and the account usage report. */
export interface AiCostStats {
  costByModel(since: Date): Promise<{ modelKey: string; calls: number; estimatedCalls: number; costUsd: number }[]>;
  /** Item id → its calls' tokens; items without recorded calls are left out. */
  itemCalls(itemIds: readonly string[]): Promise<Map<string, ItemCallUsage>>;
  /** Cost per user per UTC day of calls a user caused, from `since` on. */
  costByUserDay(since: Date): Promise<UserDayCost[]>;
}

export const AI_COST_STATS = Symbol('AI_COST_STATS');

// ---- Up-front estimates (holds, the Studio's "± per image") ----

/** Headroom on an estimate, so the real cost is almost never higher than what was held. */
export const ESTIMATE_HEADROOM = 1.2;
/** Fewest priced calls a level of history needs before its average is trusted. */
export const ESTIMATE_MIN_SAMPLES = 3;

export interface ImageCostQuery {
  modelKey: string;
  delivery: Delivery;
  /** Omitted = any format (e.g. a price list per model). */
  aspectRatio?: string;
  quality?: string;
  /** Reference photos sent with the image (input tokens grow with them). Omitted = any. */
  referenceCount?: number;
}

export interface ImageCostEstimate {
  /** USD per image incl. ESTIMATE_HEADROOM; null = the model has no costs (can't be priced). */
  usd: number | null;
  /** history: average of recent priced images; typical: the model's typical call; none: no costs. */
  basis: 'history' | 'typical' | 'none';
}

/** Port: what one image will probably cost (recent average of like images + headroom). */
export interface AiCostEstimator {
  estimateImage(query: ImageCostQuery): Promise<ImageCostEstimate>;
}

export const AI_COST_ESTIMATOR = Symbol('AI_COST_ESTIMATOR');
