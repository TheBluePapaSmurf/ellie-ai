import type { ProviderId } from './provider-adapter';

/**
 * Normalised provider failure. `kind` drives the retry policy and credit handling:
 * - rate_limited / unavailable: safe to retry (nothing was generated).
 * - uncertain: request may have been executed and billed (timeout after dispatch) → limited retry,
 *   cost logged as internal loss, never charged to the user twice.
 * - content_policy / invalid_request: permanent, do not retry.
 */
export type ProviderErrorKind =
  | 'rate_limited'
  | 'unavailable'
  | 'uncertain'
  | 'content_policy'
  | 'invalid_request'
  | 'auth';

const RETRYABLE: ReadonlySet<ProviderErrorKind> = new Set(['rate_limited', 'unavailable', 'uncertain']);

export class ProviderError extends Error {
  constructor(
    readonly provider: ProviderId,
    readonly kind: ProviderErrorKind,
    message: string,
    options?: { cause?: unknown; retryAfterMs?: number },
  ) {
    super(message, { cause: options?.cause });
    this.name = 'ProviderError';
    this.retryAfterMs = options?.retryAfterMs;
  }

  readonly retryAfterMs?: number;

  get retryable(): boolean {
    return RETRYABLE.has(this.kind);
  }
}

export const isProviderError = (error: unknown): error is ProviderError =>
  error instanceof ProviderError;
