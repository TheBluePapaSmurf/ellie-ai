import OpenAI, { APIConnectionError, APIConnectionTimeoutError, APIError, toFile } from 'openai';
import type {
  GenerationCallContext,
  ImageGenerationRequest,
  ImageGenerationResult,
  ProviderAdapter,
} from '../provider-adapter';
import { ProviderError } from '../provider-error';

/** Default output sizes per aspect ratio; a registry entry can override via params.sizes. */
const DEFAULT_SIZES: Record<string, string> = {
  '9:16': '1024x1536',
  '3:4': '1024x1536',
  '4:5': '1024x1536',
  '1:1': '1024x1024',
  '16:9': '1536x1024',
};

const QUALITY: Record<string, 'medium' | 'high'> = { standard: 'medium', high: 'high' };

export interface OpenAIImageAdapterOptions {
  apiKey: string;
  project?: string;
  timeoutMs?: number;
}

/**
 * OpenAI Images API. With reference images it uses `images.edit` (product photos as inputs);
 * without, `images.generate`. Calls are synchronous, so results cannot be fetched again later:
 * a lost connection after dispatch is reported as `uncertain`.
 */
export class OpenAIImageAdapter implements ProviderAdapter {
  readonly provider = 'openai' as const;
  readonly supportsRetrieval = false;
  private readonly client: OpenAI;

  constructor(options: OpenAIImageAdapterOptions) {
    this.client = new OpenAI({
      apiKey: options.apiKey,
      project: options.project,
      timeout: options.timeoutMs ?? 180_000,
      // Retries are owned by the job system (attempt bookkeeping + credit safety), not the SDK.
      maxRetries: 0,
    });
  }

  async generateImage(request: ImageGenerationRequest, context?: GenerationCallContext): Promise<ImageGenerationResult> {
    const sizes = { ...DEFAULT_SIZES, ...((request.params?.sizes as Record<string, string> | undefined) ?? {}) };
    const size = sizes[request.aspectRatio] ?? 'auto';
    const quality = QUALITY[request.quality ?? 'standard'] ?? 'medium';
    const common = { model: request.providerModelId, prompt: request.prompt, size, quality, n: 1 } as const;

    let dispatched = false;
    try {
      const options = { signal: context?.signal };
      const responsePromise =
        request.referenceImages.length > 0
          ? this.client.images.edit(
              {
                ...common,
                image: await Promise.all(
                  request.referenceImages.map((img, i) =>
                    toFile(img.data, `reference-${i + 1}.${extension(img.mimeType)}`, { type: img.mimeType }),
                  ),
                ),
                // Only some models accept it; enabled per model via registry params.
                ...(request.params?.inputFidelity ? { input_fidelity: request.params.inputFidelity as 'high' | 'low' } : {}),
              },
              options,
            )
          : this.client.images.generate(common, options);
      dispatched = true;
      const response = await responsePromise;

      const images = (response.data ?? []).flatMap((item) =>
        item.b64_json ? [{ mimeType: 'image/png', data: Buffer.from(item.b64_json, 'base64') }] : [],
      );
      if (images.length === 0) throw new ProviderError('openai', 'unavailable', 'OpenAI returned no image');
      return {
        images,
        usage: {
          inputTokens: response.usage?.input_tokens,
          outputTokens: response.usage?.output_tokens,
        },
      };
    } catch (error) {
      throw toProviderError(error, dispatched);
    }
  }
}

function extension(mimeType: string): string {
  return mimeType === 'image/jpeg' ? 'jpg' : mimeType.split('/')[1] ?? 'png';
}

export function toProviderError(error: unknown, dispatched: boolean): ProviderError {
  if (error instanceof ProviderError) return error;
  if (error instanceof APIConnectionTimeoutError || error instanceof APIConnectionError) {
    // Request may have reached OpenAI and be billed: never treat as a clean failure.
    return new ProviderError('openai', dispatched ? 'uncertain' : 'unavailable', error.message, { cause: error });
  }
  if (error instanceof APIError) {
    const status = error.status ?? 0;
    const code = String(error.code ?? '');
    if (status === 429) return new ProviderError('openai', 'rate_limited', error.message, { cause: error, retryAfterMs: 20_000 });
    if (status === 401 || status === 403) return new ProviderError('openai', 'auth', error.message, { cause: error });
    if (/moderation|content_policy|safety/i.test(code) || /safety system/i.test(error.message)) {
      return new ProviderError('openai', 'content_policy', error.message, { cause: error });
    }
    if (status >= 500) return new ProviderError('openai', 'unavailable', error.message, { cause: error });
    return new ProviderError('openai', 'invalid_request', error.message, { cause: error });
  }
  if (error instanceof Error && error.name === 'AbortError') {
    return new ProviderError('openai', dispatched ? 'uncertain' : 'unavailable', 'Request aborted', { cause: error });
  }
  return new ProviderError('openai', dispatched ? 'uncertain' : 'unavailable', String(error), { cause: error });
}
