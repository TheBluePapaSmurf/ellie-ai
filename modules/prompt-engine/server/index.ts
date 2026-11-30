/**
 * Server-side entry point. The engine itself is pure domain code; it is exposed here (not via
 * contracts) so prompt logic never ships to the browser.
 */
export { PromptEngine, DEFAULT_LAYERS, DEFAULT_FORMATTERS } from '../domain/prompt-engine';
export type { PromptLayer, LayerContext } from '../domain/prompt-draft';
export type { PromptFormatter } from '../domain/formatters';
