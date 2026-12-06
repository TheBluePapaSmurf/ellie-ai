import { z } from 'zod';
import { ValidationError } from '@ellie/core';

/** Public contract of the AI Model Registry. */

export const ModelProvider = z.enum(['openai', 'google']);
export type ModelProvider = z.infer<typeof ModelProvider>;

/** `text` = structured-text models used for planning (carousel copy); they never make images. */
export const ModelCapability = z.enum(['image', 'editing', 'video', 'text']);
export type ModelCapability = z.infer<typeof ModelCapability>;

/**
 * How a reference image is meant to be used by the model. PRODUCT_REFERENCE is supported by every
 * image model; the others only where validated for that model (registry `referenceRoles`).
 */
export const ReferenceRole = z.enum([
  'PRODUCT_REFERENCE',
  'AVATAR_IDENTITY_REFERENCE',
  'COMPOSITION_REFERENCE',
  /** The image being adjusted ("Adjust" a result). Only for models with the `editing` capability. */
  'EDIT_SOURCE',
]);
export type ReferenceRole = z.infer<typeof ReferenceRole>;

/**
 * How an image is produced. `direct` = synchronous call (seconds). `batch` = the provider's batch
 * API: half the provider price, but it can take up to 24 hours. Bulk and carousels offer both.
 */
export const Delivery = z.enum(['direct', 'batch']);
export type Delivery = z.infer<typeof Delivery>;

export const AspectRatio = z.enum(['9:16', '1:1', '3:4', '4:5', '16:9']);
export type AspectRatio = z.infer<typeof AspectRatio>;

export const QualityOption = z.object({
  key: z.string().min(1),
  label: z.string().min(1),
  creditCost: z.number().int().positive(),
});
export type QualityOption = z.infer<typeof QualityOption>;

/** A highlight label shown next to the model in the Studio (translated in the UI). */
export const ModelBadge = z.enum(['best-results']);
export type ModelBadge = z.infer<typeof ModelBadge>;

/** Full model specification (server-side: generation, prompt engine, admin). */
export const ModelSpec = z.object({
  key: z.string().regex(/^[a-z0-9-]+$/),
  provider: ModelProvider,
  providerModelId: z.string().min(1),
  displayName: z.string().min(1),
  description: z.string().nullable(),
  capabilities: z.array(ModelCapability).min(1),
  /** Empty for text models; every image model has at least one (seed test). */
  aspectRatios: z.array(AspectRatio),
  maxReferenceImages: z.number().int().min(0).max(16),
  referenceRoles: z.array(ReferenceRole),
  /** Empty for text models (planning is free); every image model has at least one. */
  qualityOptions: z.array(QualityOption),
  rateLimitRpm: z.number().int().positive(),
  maxConcurrency: z.number().int().positive(),
  timeoutMs: z.number().int().positive(),
  params: z.record(z.string(), z.unknown()),
  enabled: z.boolean(),
  sortOrder: z.number().int(),
  /** Optional highlight in the Studio model picker; null = none. */
  badge: ModelBadge.nullable().default(null),
});
export type ModelSpec = z.infer<typeof ModelSpec>;

/** What the browser sees: no rate limits, timeouts or provider parameters. */
export interface AiModelDto {
  key: string;
  provider: ModelProvider;
  displayName: string;
  description: string | null;
  capabilities: ModelCapability[];
  aspectRatios: AspectRatio[];
  maxReferenceImages: number;
  referenceRoles: ReferenceRole[];
  qualityOptions: QualityOption[];
  badge: ModelBadge | null;
}

export const ListModelsQuery = z.object({ capability: ModelCapability.optional() });
export type ListModelsQuery = z.infer<typeof ListModelsQuery>;

export const MODELS_API = '/api/models';

export function toAiModelDto(spec: ModelSpec): AiModelDto {
  return {
    key: spec.key,
    provider: spec.provider,
    displayName: spec.displayName,
    description: spec.description,
    capabilities: spec.capabilities,
    aspectRatios: spec.aspectRatios,
    maxReferenceImages: spec.maxReferenceImages,
    referenceRoles: spec.referenceRoles,
    qualityOptions: spec.qualityOptions,
    badge: spec.badge,
  };
}

/** Port for other modules (generation, admin): resolve models from the registry. */
export interface ModelSource {
  get(key: string): Promise<ModelSpec>;
  list(options?: { capability?: ModelCapability; includeDisabled?: boolean }): Promise<ModelSpec[]>;
}

export const MODEL_SOURCE = Symbol('MODEL_SOURCE');

// ---- Model rules (pure; shared by the API, generation and admin) ----

export interface GenerationRequestShape {
  aspectRatio: string;
  quality: string;
  referenceRoles?: readonly ReferenceRole[];
}

/**
 * Credit cost of one image at the given quality. Single source for pricing checks (API and Studio).
 * Batch delivery costs the provider half, and the user pays half too (rounded up).
 */
export function creditCostFor(model: Pick<ModelSpec, 'displayName' | 'qualityOptions'>, quality: string, delivery: Delivery = 'direct'): number {
  const option = model.qualityOptions.find((q) => q.key === quality);
  if (!option) throw new ValidationError(`${model.displayName} has no '${quality}' quality`);
  return delivery === 'batch' ? batchCreditCost(option.creditCost) : option.creditCost;
}

/** Half of the direct price, rounded up (20 → 10, 75 → 38). */
export function batchCreditCost(directCost: number): number {
  return Math.ceil(directCost / 2);
}

/** Rejects requests a model cannot fulfil, before any credits are reserved or calls are made. */
export function assertModelSupports(model: ModelSpec, request: GenerationRequestShape): void {
  if (!model.enabled) throw new ValidationError(`${model.displayName} is not available right now`);
  if (!model.capabilities.includes('image')) {
    throw new ValidationError(`${model.displayName} can't generate images`);
  }
  if (!model.aspectRatios.includes(request.aspectRatio as ModelSpec['aspectRatios'][number])) {
    throw new ValidationError(`${model.displayName} doesn't support ${request.aspectRatio}`);
  }
  creditCostFor(model, request.quality);
}

/** PRODUCT_REFERENCE is universal; EDIT_SOURCE follows the `editing` capability; other roles only when validated for the model. */
export function supportsReferenceRole(model: Pick<ModelSpec, 'referenceRoles' | 'capabilities'>, role: ReferenceRole): boolean {
  if (role === 'EDIT_SOURCE') return model.capabilities.includes('editing');
  return role === 'PRODUCT_REFERENCE' || model.referenceRoles.includes(role);
}

// ---- Admin ----

/** Full model incl. operational fields, for the admin console only. */
export interface AdminModelDto extends ModelSpec {
  /** Our estimate of what the provider charges per image (USD), for cost reporting. */
  costPerImageUsd: number | null;
}

export const UpdateModelInput = z
  .object({
    displayName: z.string().trim().min(1).max(60),
    description: z.string().trim().max(200).nullable(),
    enabled: z.boolean(),
    sortOrder: z.number().int(),
    /** Empty for text models (planning is free); every image model has at least one. */
  qualityOptions: z.array(QualityOption),
    rateLimitRpm: z.number().int().min(1).max(10_000),
    maxConcurrency: z.number().int().min(1).max(500),
    timeoutMs: z.number().int().min(5_000).max(600_000),
    costPerImageUsd: z.number().min(0).max(10).nullable(),
    badge: ModelBadge.nullable(),
  })
  .partial();
export type UpdateModelInput = z.infer<typeof UpdateModelInput>;

export const ADMIN_MODELS_API = '/api/admin/models';

/** Params that are bookkeeping for Ellie, never sent to a provider. */
const INTERNAL_PARAMS = new Set(['costPerImageUsd']);

/** The model params a provider call may use (internal bookkeeping such as cost removed). */
export function providerParams(params: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(params).filter(([key]) => !INTERNAL_PARAMS.has(key)));
}

export function costPerImageUsd(spec: ModelSpec): number | null {
  const value = spec.params.costPerImageUsd;
  return typeof value === 'number' ? value : null;
}
