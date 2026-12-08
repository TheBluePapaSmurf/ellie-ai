/**
 * Server-side entry point. The engine itself is pure domain code; it is exposed here (not via
 * contracts) so prompt logic never ships to the browser.
 */
export { PromptEngine, DEFAULT_LAYERS, DEFAULT_FORMATTERS } from '../domain/prompt-engine';
export type { PromptLayer, LayerContext } from '../domain/prompt-draft';
export type { PromptFormatter } from '../domain/formatters';
export { CarouselPlannerV1, CarouselPlannerV2, sampleCarouselPlan } from '../domain/carousel-planner';
export { HeadlineWriterV1, HeadlineWriterV2, sampleHeadlines } from '../domain/headline-writer';
export { BrandStyleAnalystV1, ensureReadable } from '../domain/brand-style-analyst';
export { PostCopywriterV1 } from '../domain/post-copywriter';
export { ChatWriterV1, sampleChatScript } from '../domain/chat-writer';
export { NAMING_BATCH, ProductNamerV1 } from '../domain/product-namer';
export { ProductLookWriterV1 } from '../domain/product-look-writer';
export { ProductDetailsReaderV1, fakeProductDetailsAnswer } from '../domain/product-details-reader';
export { brandLook } from '../domain/brand-look';
export { fakeTextModelAnswer } from '../domain/fake-answers';
export { FocusFinderV1 } from '../domain/focus-finder';
export { PostPlannerV1, samplePostPlan, fakePostPlanAnswer } from '../domain/post-planner';
