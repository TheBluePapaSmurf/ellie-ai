/**
 * Provider-agnostic image generation contract. The Prompt Engine produces a PromptSpec; the
 * generation module turns it into an ImageGenerationRequest for whichever adapter the Model
 * Registry points at. Adding a model of an existing provider = registry row, no code.
 */
export type ProviderId = 'openai' | 'google' | 'fake';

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
  readonly outputTokens?: number;
  /** Our best estimate of what the provider bills us, in USD. */
  readonly estimatedCostUsd?: number;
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
}
