import { z } from 'zod';

/** Public contract of the AI Model Registry. */

export const ModelProvider = z.enum(['openai', 'google']);
export type ModelProvider = z.infer<typeof ModelProvider>;

export const ModelCapability = z.enum(['image', 'editing', 'video']);
export type ModelCapability = z.infer<typeof ModelCapability>;

/**
 * How a reference image is meant to be used by the model. PRODUCT_REFERENCE is supported by every
 * image model; the others only where validated for that model (registry `referenceRoles`).
 */
export const ReferenceRole = z.enum([
  'PRODUCT_REFERENCE',
  'AVATAR_IDENTITY_REFERENCE',
  'COMPOSITION_REFERENCE',
]);
export type ReferenceRole = z.infer<typeof ReferenceRole>;

export const AspectRatio = z.enum(['9:16', '1:1', '3:4', '4:5', '16:9']);
export type AspectRatio = z.infer<typeof AspectRatio>;

export const QualityOption = z.object({
  key: z.string().min(1),
  label: z.string().min(1),
  creditCost: z.number().int().positive(),
});
export type QualityOption = z.infer<typeof QualityOption>;

/** Full model specification (server-side: generation, prompt engine, admin). */
export const ModelSpec = z.object({
  key: z.string().regex(/^[a-z0-9-]+$/),
  provider: ModelProvider,
  providerModelId: z.string().min(1),
  displayName: z.string().min(1),
  description: z.string().nullable(),
  capabilities: z.array(ModelCapability).min(1),
  aspectRatios: z.array(AspectRatio).min(1),
  maxReferenceImages: z.number().int().min(0).max(16),
  referenceRoles: z.array(ReferenceRole),
  qualityOptions: z.array(QualityOption).min(1),
  rateLimitRpm: z.number().int().positive(),
  maxConcurrency: z.number().int().positive(),
  timeoutMs: z.number().int().positive(),
  params: z.record(z.string(), z.unknown()),
  enabled: z.boolean(),
  sortOrder: z.number().int(),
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
  };
}
