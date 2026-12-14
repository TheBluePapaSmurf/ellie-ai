import OpenAI, { APIConnectionError, APIConnectionTimeoutError, APIError, toFile } from 'openai';
import type {
  BatchPoll,
  GenerationCallContext,
  ImageGenerationRequest,
  ImageGenerationResult,
  ProviderAdapter,
  ProviderUsage,
} from '../provider-adapter';
import { ProviderError, type ProviderErrorKind } from '../provider-error';

/**
 * Default output sizes per aspect ratio (≈ 1K: about one megapixel, edges multiples of 16, exact ratios);
 * a registry entry can override via params.sizes. Output tokens grow with the pixel count, and a TikTok
 * post doesn't need more.
 */
const DEFAULT_SIZES: Record<string, string> = {
  '9:16': '720x1280',
  '3:4': '864x1152',
  '4:5': '896x1120',
  '1:1': '1024x1024',
  '16:9': '1280x720',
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
 *
 * Batch: one request per batch through the Batch API (`/v1/images/edits` accepts JSON with the
 * images as data URLs there), half price, finished within 24 h.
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
    const common = commonParams(request);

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
      if (images.length === 0) throw new ProviderError('openai', 'unavailable', 'OpenAI returned no image', { usage: toUsage(response.usage) });
      return {
        images,
        usage: toUsage(response.usage),
      };
    } catch (error) {
      throw toProviderError(error, dispatched);
    }
  }

  async submitBatch(request: ImageGenerationRequest, context?: Pick<GenerationCallContext, 'signal'>): Promise<{ batchId: string }> {
    const edit = request.referenceImages.length > 0;
    const endpoint = edit ? '/v1/images/edits' : '/v1/images/generations';
    const body = {
      ...commonParams(request),
      ...(edit
        ? {
            images: request.referenceImages.map((img) => ({ image_url: `data:${img.mimeType};base64,${img.data.toString('base64')}` })),
            ...(request.params?.inputFidelity ? { input_fidelity: request.params.inputFidelity } : {}),
          }
        : {}),
    };
    const line = JSON.stringify({ custom_id: 'image', method: 'POST', url: endpoint, body });
    let created = false;
    try {
      const file = await this.client.files.create(
        { file: await toFile(Buffer.from(`${line}\n`), 'request.jsonl', { type: 'application/jsonl' }), purpose: 'batch' },
        { signal: context?.signal },
      );
      created = true;
      const batch = await this.client.batches.create(
        { input_file_id: file.id, endpoint, completion_window: '24h' },
        { signal: context?.signal },
      );
      return { batchId: batch.id };
    } catch (error) {
      // Lost while creating the batch: it may exist and run (billed) without us knowing its id.
      throw toProviderError(error, created);
    }
  }

  async pollBatch(batchId: string, context?: Pick<GenerationCallContext, 'signal'>): Promise<BatchPoll> {
    try {
      const batch = await this.client.batches.retrieve(batchId, { signal: context?.signal });
      switch (batch.status) {
        case 'completed': {
          const fileId = batch.output_file_id ?? batch.error_file_id;
          if (!fileId) return failed('unavailable', 'OpenAI batch finished without output');
          const text = await (await this.client.files.content(fileId, { signal: context?.signal })).text();
          void this.cleanUp([batch.input_file_id, batch.output_file_id, batch.error_file_id]);
          return parseBatchLine(text);
        }
        case 'failed':
          return failed('invalid_request', batch.errors?.data?.[0]?.message ?? 'OpenAI rejected the batch');
        case 'expired':
          return failed('unavailable', 'OpenAI did not finish the batch within 24 hours');
        case 'cancelled': {
          // A cancelled batch keeps what it had already finished (and billed): use it.
          if (batch.output_file_id) {
            const text = await (await this.client.files.content(batch.output_file_id, { signal: context?.signal })).text();
            const done = text.trim() ? parseBatchLine(text) : null;
            if (done?.state === 'succeeded') {
              void this.cleanUp([batch.input_file_id, batch.output_file_id, batch.error_file_id]);
              return done;
            }
          }
          void this.cleanUp([batch.input_file_id, batch.output_file_id, batch.error_file_id]);
          return failed('unavailable', 'The OpenAI batch was cancelled');
        }
        default:
          return { state: 'pending' };
      }
    } catch (error) {
      // Polling failed (network, 5xx): the batch itself is unaffected, the caller polls again.
      throw toProviderError(error, false);
    }
  }

  /** OpenAI stops the batch within about 10 minutes ("cancelling" → "cancelled"); polls report the outcome. */
  async cancelBatch(batchId: string, context?: Pick<GenerationCallContext, 'signal'>): Promise<void> {
    try {
      await this.client.batches.cancel(batchId, { signal: context?.signal });
    } catch (error) {
      throw toProviderError(error, false);
    }
  }

  /** Batch files are only needed until the result is read; failures here don't matter. */
  private async cleanUp(fileIds: (string | null | undefined)[]): Promise<void> {
    await Promise.all(fileIds.filter((id): id is string => Boolean(id)).map((id) => this.client.files.delete(id).catch(() => undefined)));
  }
}

function commonParams(request: ImageGenerationRequest) {
  const sizes = { ...DEFAULT_SIZES, ...((request.params?.sizes as Record<string, string> | undefined) ?? {}) };
  const size = sizes[request.aspectRatio] ?? 'auto';
  const quality = QUALITY[request.quality ?? 'standard'] ?? 'medium';
  return { model: request.providerModelId, prompt: request.prompt, size, quality, n: 1 } as const;
}

interface OpenAIUsage {
  input_tokens?: number;
  output_tokens?: number;
  input_tokens_details?: { text_tokens?: number; image_tokens?: number } | null;
}

/** Tokens as OpenAI reports them; text and image input are priced differently, so keep the split. */
export function toUsage(usage: OpenAIUsage | null | undefined): ProviderUsage {
  return {
    inputTokens: usage?.input_tokens,
    inputTextTokens: usage?.input_tokens_details?.text_tokens,
    inputImageTokens: usage?.input_tokens_details?.image_tokens,
    outputTokens: usage?.output_tokens,
  };
}

function failed(kind: ProviderErrorKind, message: string): BatchPoll {
  return { state: 'failed', error: new ProviderError('openai', kind, message) };
}

interface BatchLine {
  response?: { status_code?: number; body?: { data?: { b64_json?: string }[]; usage?: OpenAIUsage; error?: { code?: string; message?: string } } };
  error?: { code?: string; message?: string } | null;
}

/** One request per batch: the first JSONL line is our result. */
export function parseBatchLine(text: string): BatchPoll {
  const first = text.split('\n').find((l) => l.trim());
  if (!first) return failed('unavailable', 'OpenAI batch output was empty');
  const line = JSON.parse(first) as BatchLine;
  const status = line.response?.status_code ?? 0;
  const body = line.response?.body;
  if (status === 200 && body?.data?.[0]?.b64_json) {
    return {
      state: 'succeeded',
      result: {
        images: body.data.flatMap((d) => (d.b64_json ? [{ mimeType: 'image/png', data: Buffer.from(d.b64_json, 'base64') }] : [])),
        usage: toUsage(body.usage),
      },
    };
  }
  const error = body?.error ?? line.error ?? undefined;
  const message = error?.message ?? `OpenAI batch request failed (${status || 'no status'})`;
  const code = String(error?.code ?? '');
  if (/moderation|content_policy|safety/i.test(code) || /safety system/i.test(message)) return failed('content_policy', message);
  if (status === 429 || status >= 500) return failed('unavailable', message);
  if (status === 401 || status === 403) return failed('auth', message);
  return failed('invalid_request', message);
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
