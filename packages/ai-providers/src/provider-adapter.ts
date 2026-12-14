import type { ProviderError } from './provider-error';
import type { ProviderId } from './provider-id';

export type { ProviderId };

/**
 * Provider-agnostic image generation contract. The Prompt Engine produces a PromptSpec; the
 * generation module turns it into an ImageGenerationRequest for whichever adapter the Model
 * Registry points at. Adding a model of an existing provider = registry row, no code.
 */
export interface BinaryImage {
  readonly mimeType: string;
  readonly data: Buffer;
}

export interface ImageGenerationRequest {
  /** Model id as known by the provider (from the Model Registry). */
  readonly providerModelId: string;
  /** Provider-formatted prompt (the Prompt Engine's ModelAdapterLayer already shaped it). */
  readonly prompt: string;
  readonly negativePrompt?: string;
  readonly referenceImages: readonly BinaryImage[];
  /** e.g. "9:16", "1:1", "3:4" */
  readonly aspectRatio: string;
  readonly quality?: string;
  /** Extra provider-specific parameters from the registry entry. */
  readonly params?: Readonly<Record<string, unknown>>;
}

export interface ProviderUsage {
  readonly inputTokens?: number;
  /** Of the input: text and image tokens (priced differently), when the provider reports them. */
  readonly inputTextTokens?: number;
  readonly inputImageTokens?: number;
  readonly inputAudioTokens?: number;
  readonly outputTokens?: number;
}

/**
 * Who a call is for, so its cost can be recorded (ai-usage wraps the adapters). Plain data: this
 * package knows nothing about the modules that read it.
 */
export interface CallMeta {
  /** Model Registry key (its token rates price the call). */
  readonly modelKey: string;
  /** Null for calls no user caused (evaluations, maintenance). */
  readonly userId: string | null;
  /** What the call is for (ai-usage AiCallKind, e.g. 'headline'). */
  readonly kind: string;
}

export interface ImageGenerationResult {
  readonly images: readonly BinaryImage[];
  readonly providerRequestId?: string;
  readonly usage?: ProviderUsage;
}

export interface GenerationCallContext {
  readonly signal?: AbortSignal;
  /**
   * Called as soon as the provider has accepted the request and returned an id, BEFORE waiting
   * for the result. The caller persists it so a lost connection can be recovered via `retrieve`
   * instead of paying for a second generation.
   */
  readonly onDispatched?: (providerRequestId: string) => Promise<void>;
}

/** State of a request sent through the provider's batch API (half price, up to 24 h). */
export type BatchPoll =
  | { readonly state: 'pending' }
  | { readonly state: 'succeeded'; readonly result: ImageGenerationResult }
  | { readonly state: 'failed'; readonly error: ProviderError };

export interface ProviderAdapter {
  readonly provider: ProviderId;
  /** True when results can be fetched later by id (enables safe recovery after network loss). */
  readonly supportsRetrieval: boolean;
  generateImage(
    request: ImageGenerationRequest,
    context?: GenerationCallContext,
  ): Promise<ImageGenerationResult>;
  /** Only when supportsRetrieval: fetch the result of an earlier dispatched request. */
  retrieve?(providerRequestId: string, context?: GenerationCallContext): Promise<ImageGenerationResult>;
  /**
   * Batch API: queues ONE request and returns the provider's batch id at once. The result is
   * fetched later with `pollBatch`. Adapters without batch support leave both out.
   */
  submitBatch?(request: ImageGenerationRequest, context?: Pick<GenerationCallContext, 'signal'>): Promise<{ batchId: string }>;
  /** Never throws for a finished batch: its failure comes back as `{ state: 'failed' }`. */
  pollBatch?(batchId: string, context?: Pick<GenerationCallContext, 'signal'>): Promise<BatchPoll>;
  /**
   * Asks the provider to stop a batch that takes too long. Not instant and not certain: keep
   * polling, which then reports either the result (it ran after all, and is billed) or a failure.
   */
  cancelBatch?(batchId: string, context?: Pick<GenerationCallContext, 'signal'>): Promise<void>;
}

/** True when the adapter can run requests through the provider's batch API. */
export function supportsBatch(adapter: ProviderAdapter): adapter is ProviderAdapter & Required<Pick<ProviderAdapter, 'submitBatch' | 'pollBatch'>> {
  return typeof adapter.submitBatch === 'function' && typeof adapter.pollBatch === 'function';
}
