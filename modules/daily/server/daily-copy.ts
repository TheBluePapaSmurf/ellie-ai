import { isProviderError, type ProviderId, type TextModelRegistry } from '@ellie/ai-providers';
import type { ModelSource } from '@ellie/mod-models/contracts';
import type { CarouselLanguage, PostCopy, PostCopyInput, PostCopywriter } from '@ellie/mod-prompt-engine/contracts';
import type { Logger } from '@ellie/observability';
import { aiCallMeta } from '@ellie/mod-ai-usage/contracts';

const BATCH = 10;

/**
 * Captions and hashtags for a drop, ten posts per text-model call. Best effort: a post without
 * copy still has its image, so failures are logged and those posts simply get no caption.
 */
export class DailyCopy {
  constructor(
    private readonly deps: { models: ModelSource; textModels: TextModelRegistry; writer: PostCopywriter; logger: Logger },
  ) {}

  async write(userId: string, language: CarouselLanguage, posts: PostCopyInput['posts']): Promise<Map<string, PostCopy>> {
    const copy = new Map<string, PostCopy>();
    if (posts.length === 0) return copy;
    const [model] = await this.deps.models.list({ capability: 'text' });
    if (!model) {
      this.deps.logger.warn('daily copy skipped: no text model enabled');
      return copy;
    }
    const adapter = this.deps.textModels.get(model.provider as ProviderId);
    for (let i = 0; i < posts.length; i += BATCH) {
      const batch = posts.slice(i, i + BATCH);
      const request = this.deps.writer.request({ language, posts: batch });
      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          const answer = await adapter.generateJson(
            { providerModelId: model.providerModelId, ...request },
            { signal: AbortSignal.timeout(model.timeoutMs), meta: aiCallMeta(model, userId, 'post-copy') },
          );
          for (const [ref, post] of this.deps.writer.parse(answer.json, batch.map((p) => p.ref), language)) copy.set(ref, post);
          break;
        } catch (error) {
          if (attempt < 2 && isProviderError(error) && error.retryable) continue;
          this.deps.logger.warn({ err: error, posts: batch.length }, 'daily copy batch failed');
          break;
        }
      }
    }
    return copy;
  }
}
