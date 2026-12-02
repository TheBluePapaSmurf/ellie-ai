/**
 * DI tokens for infrastructure. Modules inject ports by token (`@Inject(STORAGE)`), never concrete
 * classes, so adapters can be swapped (GCS ↔ in-memory, real ↔ fake providers) without code changes.
 */
export const DB = Symbol('DB');
export const STORAGE = Symbol('STORAGE');
export const LOGGER = Symbol('LOGGER');
export const CLOCK = Symbol('CLOCK');
export const REDIS = Symbol('REDIS');
export const CACHE = Symbol('CACHE');
/** Cached signed-download-URL service (CachedUrlSigner). */
export const URL_SIGNER = Symbol('URL_SIGNER');
/** Shared Limiter (Redis): API rate limits. */
export const RATE_LIMITER = Symbol('RATE_LIMITER');
/** Cross-instance cache invalidation (InvalidationBus). */
export const INVALIDATION_BUS = Symbol('INVALIDATION_BUS');
/** Text models for planning and analysis (TextModelRegistry from @ellie/ai-providers). Provided by the API shell. */
export const TEXT_MODELS = Symbol('TEXT_MODELS');
/** Speech-to-text for voice prompts (Transcriber from @ellie/ai-providers). Provided by the API shell. */
export const TRANSCRIBER = Symbol('TRANSCRIBER');
