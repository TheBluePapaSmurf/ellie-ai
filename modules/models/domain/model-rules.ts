import { ValidationError } from '@ellie/core';
import type { ModelSpec, ReferenceRole } from '../contracts';

export interface GenerationRequestShape {
  aspectRatio: string;
  quality: string;
  referenceRoles?: readonly ReferenceRole[];
}

/** Credit cost of one image at the given quality. Single source for pricing checks. */
export function creditCostFor(model: ModelSpec, quality: string): number {
  const option = model.qualityOptions.find((q) => q.key === quality);
  if (!option) throw new ValidationError(`${model.displayName} has no '${quality}' quality`);
  return option.creditCost;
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

/** PRODUCT_REFERENCE is universal; other roles only when validated for the model. */
export function supportsReferenceRole(model: ModelSpec, role: ReferenceRole): boolean {
  return role === 'PRODUCT_REFERENCE' || model.referenceRoles.includes(role);
}
