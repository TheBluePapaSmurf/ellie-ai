import { createHash, randomUUID } from 'node:crypto';
import type {
  BatchPoll,
  GenerationCallContext,
  ImageGenerationRequest,
  ImageGenerationResult,
  ProviderAdapter,
} from '../provider-adapter';
import { ProviderError, type ProviderErrorKind } from '../provider-error';
import { solidPng } from './png';

export interface FakeImageAdapterOptions {
  latencyMs?: number;
  /** Fail the next N calls with this kind — for testing retries and credit handling. */
  failNext?: { count: number; kind: ProviderErrorKind };
  /** How long a fake batch stays pending (default: one poll). */
  batchLatencyMs?: number;
}

const SIZE_BY_RATIO: Record<string, [number, number]> = {
  '9:16': [288, 512],
  '1:1': [512, 512],
  '3:4': [384, 512],
  '4:5': [410, 512],
  '16:9': [512, 288],
};

/**
 * Deterministic, free provider for local development, CI and E2E tests.
 * Output colour is derived from the prompt hash, so different prompts give visibly different images.
 */
export class FakeImageAdapter implements ProviderAdapter {
  readonly provider = 'fake' as const;
  readonly supportsRetrieval = true;
  private readonly results = new Map<string, ImageGenerationResult>();
  private readonly batches = new Map<string, { readyAt: number; result?: ImageGenerationResult; error?: ProviderError }>();
  private failuresLeft: number;
  calls = 0;
  batchSubmits = 0;

  constructor(private readonly options: FakeImageAdapterOptions = {}) {
    this.failuresLeft = options.failNext?.count ?? 0;
  }

  async generateImage(
    request: ImageGenerationRequest,
    context?: GenerationCallContext,
  ): Promise<ImageGenerationResult> {
    this.calls++;
    this.failIfScheduled();

    const requestId = `fake_${randomUUID()}`;
    await context?.onDispatched?.(requestId);
    if (this.options.latencyMs) await delay(this.options.latencyMs, context?.signal);

    const result = render(request, requestId);
    this.results.set(requestId, result);
    return result;
  }

  /** A scheduled failure hits the batch's result (like a provider rejecting it), not the submit. */
  async submitBatch(request: ImageGenerationRequest): Promise<{ batchId: string }> {
    this.batchSubmits++;
    const batchId = `fake_batch_${randomUUID()}`;
    let error: ProviderError | undefined;
    try {
      this.failIfScheduled();
    } catch (e) {
      error = e as ProviderError;
    }
    this.batches.set(batchId, {
      readyAt: Date.now() + (this.options.batchLatencyMs ?? 0),
      ...(error ? { error } : { result: render(request, batchId) }),
    });
    return { batchId };
  }

  async pollBatch(batchId: string): Promise<BatchPoll> {
    const batch = this.batches.get(batchId);
    if (!batch) return { state: 'failed', error: new ProviderError('fake', 'unavailable', `Unknown batch ${batchId}`) };
    if (Date.now() < batch.readyAt) return { state: 'pending' };
    return batch.error ? { state: 'failed', error: batch.error } : { state: 'succeeded', result: batch.result! };
  }

  /** A batch that isn't ready yet is stopped (its next poll fails as `unavailable`); a ready one keeps its result. */
  async cancelBatch(batchId: string): Promise<void> {
    const batch = this.batches.get(batchId);
    if (!batch || Date.now() >= batch.readyAt) return;
    this.batches.set(batchId, { readyAt: 0, error: new ProviderError('fake', 'unavailable', 'The batch was cancelled') });
  }

  private failIfScheduled(): void {
    if (this.failuresLeft > 0 && this.options.failNext) {
      this.failuresLeft--;
      throw new ProviderError('fake', this.options.failNext.kind, `Simulated ${this.options.failNext.kind}`);
    }
  }

  async retrieve(providerRequestId: string): Promise<ImageGenerationResult> {
    const result = this.results.get(providerRequestId);
    if (!result) throw new ProviderError('fake', 'invalid_request', `Unknown request ${providerRequestId}`);
    return result;
  }
}

export const FAKE_IMAGE_USAGE = { inputTokens: 1_100, inputTextTokens: 700, inputImageTokens: 400, outputTokens: 250 } as const;

/** Colour from the prompt hash, so different prompts look different. */
function render(request: ImageGenerationRequest, requestId: string): ImageGenerationResult {
  const digest = createHash('sha256').update(request.prompt).digest();
  const [width, height] = SIZE_BY_RATIO[request.aspectRatio] ?? [512, 512];
  return {
    images: [{ mimeType: 'image/png', data: solidPng(width, height, [digest[0]!, digest[1]!, digest[2]!]) }],
    providerRequestId: requestId,
    // Plausible counts (1K image, one reference photo), so cost bookkeeping works offline.
    usage: FAKE_IMAGE_USAGE,
  };
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(new ProviderError('fake', 'uncertain', 'Aborted after dispatch'));
    });
  });
}
