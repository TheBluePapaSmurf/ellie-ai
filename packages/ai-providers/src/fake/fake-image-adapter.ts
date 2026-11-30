import { createHash, randomUUID } from 'node:crypto';
import type {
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
  private failuresLeft: number;
  calls = 0;

  constructor(private readonly options: FakeImageAdapterOptions = {}) {
    this.failuresLeft = options.failNext?.count ?? 0;
  }

  async generateImage(
    request: ImageGenerationRequest,
    context?: GenerationCallContext,
  ): Promise<ImageGenerationResult> {
    this.calls++;
    if (this.failuresLeft > 0 && this.options.failNext) {
      this.failuresLeft--;
      throw new ProviderError('fake', this.options.failNext.kind, `Simulated ${this.options.failNext.kind}`);
    }

    const requestId = `fake_${randomUUID()}`;
    await context?.onDispatched?.(requestId);
    if (this.options.latencyMs) await delay(this.options.latencyMs, context?.signal);

    const digest = createHash('sha256').update(request.prompt).digest();
    const [width, height] = SIZE_BY_RATIO[request.aspectRatio] ?? [512, 512];
    const result: ImageGenerationResult = {
      images: [{ mimeType: 'image/png', data: solidPng(width, height, [digest[0]!, digest[1]!, digest[2]!]) }],
      providerRequestId: requestId,
      usage: { estimatedCostUsd: 0 },
    };
    this.results.set(requestId, result);
    return result;
  }

  async retrieve(providerRequestId: string): Promise<ImageGenerationResult> {
    const result = this.results.get(providerRequestId);
    if (!result) throw new ProviderError('fake', 'invalid_request', `Unknown request ${providerRequestId}`);
    return result;
  }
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
