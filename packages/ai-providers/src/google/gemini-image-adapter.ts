import { ApiError, GoogleGenAI, JobState, type GenerateContentConfig, type GenerateContentResponse, type Part } from '@google/genai';
import type {
  BatchPoll,
  GenerationCallContext,
  ImageGenerationRequest,
  ImageGenerationResult,
  ProviderAdapter,
} from '../provider-adapter';
import { ProviderError } from '../provider-error';

const IMAGE_SIZE: Record<string, string> = { standard: '1K', high: '4K' };
const BLOCKED = /SAFETY|PROHIBITED|BLOCKLIST|SPII|RECITATION/i;

export interface GeminiImageAdapterOptions {
  apiKey: string;
  timeoutMs?: number;
}

/**
 * Gemini image models via the Gemini Developer API (generateContent with IMAGE output).
 * Reference images go in as inline parts BEFORE the instruction text, in PromptSpec order.
 * No retrieval by id: a lost connection after dispatch is reported as `uncertain`.
 * Batch: one inlined request per batch job (Gemini Batch API, half price, target 24 h).
 */
export class GeminiImageAdapter implements ProviderAdapter {
  readonly provider = 'google' as const;
  readonly supportsRetrieval = false;
  private readonly client: GoogleGenAI;

  constructor(private readonly options: GeminiImageAdapterOptions) {
    this.client = new GoogleGenAI({ apiKey: options.apiKey });
  }

  async generateImage(request: ImageGenerationRequest, context?: GenerationCallContext): Promise<ImageGenerationResult> {
    let response: GenerateContentResponse;
    try {
      response = await this.client.models.generateContent({
        model: request.providerModelId,
        contents: [{ role: 'user', parts: partsOf(request) }],
        config: {
          ...imageConfig(request),
          abortSignal: context?.signal,
          httpOptions: { timeout: this.options.timeoutMs ?? 180_000 },
        },
      });
    } catch (error) {
      throw toProviderError(error);
    }
    return resultOf(response);
  }

  async submitBatch(request: ImageGenerationRequest, context?: Pick<GenerationCallContext, 'signal'>): Promise<{ batchId: string }> {
    try {
      const job = await this.client.batches.create({
        model: request.providerModelId,
        src: [{ contents: [{ role: 'user', parts: partsOf(request) }], config: imageConfig(request) }],
        config: { displayName: 'ellie-image', ...(context?.signal ? { abortSignal: context.signal } : {}) },
      });
      if (!job.name) throw new ProviderError('google', 'unavailable', 'Gemini created a batch without a name');
      return { batchId: job.name };
    } catch (error) {
      throw toProviderError(error);
    }
  }

  async pollBatch(batchId: string): Promise<BatchPoll> {
    let job;
    try {
      job = await this.client.batches.get({ name: batchId });
    } catch (error) {
      // Polling failed: the batch itself is unaffected, the caller polls again.
      const mapped = toProviderError(error);
      throw mapped.kind === 'uncertain' ? new ProviderError('google', 'unavailable', mapped.message, { cause: error }) : mapped;
    }
    switch (job.state) {
      case JobState.JOB_STATE_SUCCEEDED: {
        const answer = job.dest?.inlinedResponses?.[0];
        if (!answer?.response) {
          return { state: 'failed', error: new ProviderError('google', answer?.error ? 'invalid_request' : 'unavailable', answer?.error?.message ?? 'Gemini batch finished without a result') };
        }
        try {
          return { state: 'succeeded', result: resultOf(answer.response as GenerateContentResponse) };
        } catch (error) {
          return { state: 'failed', error: toProviderError(error) };
        }
      }
      case JobState.JOB_STATE_FAILED:
        return { state: 'failed', error: new ProviderError('google', 'invalid_request', job.error?.message ?? 'Gemini rejected the batch') };
      case JobState.JOB_STATE_CANCELLED:
      case JobState.JOB_STATE_EXPIRED:
        return { state: 'failed', error: new ProviderError('google', 'unavailable', `Gemini batch ended: ${job.state}`) };
      default:
        return { state: 'pending' };
    }
  }
}

/** Reference images go in BEFORE the instruction text, in PromptSpec order. */
function partsOf(request: ImageGenerationRequest): Part[] {
  return [
    ...request.referenceImages.map((img) => ({ inlineData: { mimeType: img.mimeType, data: img.data.toString('base64') } })),
    { text: request.prompt },
  ];
}

function imageConfig(request: ImageGenerationRequest): GenerateContentConfig {
  return {
    responseModalities: ['IMAGE'],
    imageConfig: { aspectRatio: request.aspectRatio, imageSize: IMAGE_SIZE[request.quality ?? 'standard'] ?? '1K' },
  };
}

function resultOf(response: GenerateContentResponse): ImageGenerationResult {
  const candidate = response.candidates?.[0];
  const images = (candidate?.content?.parts ?? []).flatMap((part) =>
    part.inlineData?.data ? [{ mimeType: part.inlineData.mimeType ?? 'image/png', data: Buffer.from(part.inlineData.data, 'base64') }] : [],
  );
  if (images.length === 0) {
    const reason = `${candidate?.finishReason ?? ''} ${response.promptFeedback?.blockReason ?? ''}`.trim();
    if (BLOCKED.test(reason)) throw new ProviderError('google', 'content_policy', `Blocked by Gemini safety filters (${reason})`);
    throw new ProviderError('google', 'unavailable', `Gemini returned no image${reason ? ` (${reason})` : ''}`);
  }
  return {
    images,
    providerRequestId: response.responseId,
    usage: { inputTokens: response.usageMetadata?.promptTokenCount, outputTokens: response.usageMetadata?.candidatesTokenCount },
  };
}

function toProviderError(error: unknown): ProviderError {
  if (error instanceof ProviderError) return error;
  if (error instanceof ApiError) {
    const status = error.status;
    if (status === 429) return new ProviderError('google', 'rate_limited', error.message, { cause: error, retryAfterMs: 20_000 });
    if (status === 401 || status === 403) return new ProviderError('google', 'auth', error.message, { cause: error });
    if (status >= 500) return new ProviderError('google', 'unavailable', error.message, { cause: error });
    if (BLOCKED.test(error.message)) return new ProviderError('google', 'content_policy', error.message, { cause: error });
    return new ProviderError('google', 'invalid_request', error.message, { cause: error });
  }
  // Network failure or timeout mid-request: the generation may have run and been billed.
  return new ProviderError('google', 'uncertain', error instanceof Error ? error.message : String(error), { cause: error });
}
