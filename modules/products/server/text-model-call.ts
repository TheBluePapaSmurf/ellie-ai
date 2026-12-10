import { isProviderError, type BinaryImage, type ProviderId, type TextModelRegistry } from '@ellie/ai-providers';
import { AppError, ValidationError } from '@ellie/core';
import { aiCallMeta, type AiCallKind } from '@ellie/mod-ai-usage/contracts';
import type { ModelSource } from '@ellie/mod-models/contracts';
import type { PlannerRequest } from '@ellie/mod-prompt-engine/contracts';

export interface TextModelCall<T> {
  request: PlannerRequest;
  images?: readonly BinaryImage[];
  temperature: number;
  /** Validates the answer; a ValidationError counts as a bad answer worth one quiet retry. */
  parse: (json: unknown) => T;
  /** Who the call is for and what it does (its cost is recorded). */
  meta: { userId: string; kind: AiCallKind };
  /** Shown when no text model is configured. */
  notSetUp: string;
  /** Shown when the model can't give a usable answer right now. */
  unavailable: string;
}

/**
 * One structured call to the first text model in the registry, with one quiet retry for
 * retryable provider errors and unusable answers. Shared by house-style detection and
 * shop-page reading so both behave the same.
 */
export async function askTextModel<T>(models: ModelSource, textModels: TextModelRegistry, call: TextModelCall<T>): Promise<T> {
  const [model] = await models.list({ capability: 'text' });
  if (!model) throw new AppError('UNAVAILABLE', call.notSetUp);
  const adapter = textModels.get(model.provider as ProviderId);

  for (let attempt = 1; ; attempt++) {
    try {
      const answer = await adapter.generateJson(
        { providerModelId: model.providerModelId, ...call.request, images: call.images, temperature: call.temperature },
        { signal: AbortSignal.timeout(model.timeoutMs), meta: aiCallMeta(model, call.meta.userId, call.meta.kind) },
      );
      return call.parse(answer.json);
    } catch (error) {
      const retryable = (isProviderError(error) && error.retryable) || error instanceof ValidationError;
      if (attempt < 2 && retryable) continue;
      throw new AppError('UNAVAILABLE', call.unavailable);
    }
  }
}
