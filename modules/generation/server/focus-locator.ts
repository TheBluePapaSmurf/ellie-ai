import type { BinaryImage, ProviderId, TextModelRegistry } from '@ellie/ai-providers';
import type { FocusBox } from '@ellie/mod-editor/contracts';
import type { ModelSource } from '@ellie/mod-models/contracts';
import type { FocusFinder } from '@ellie/mod-prompt-engine/contracts';
import type { Logger } from '@ellie/observability';
import { aiCallMeta } from '@ellie/mod-ai-usage/contracts';

/** Where the parts of a generated photo are that overlay text must not cover. */
export interface FocusLocator {
  /** Null when unknown (no text model, a failed call): the editor then uses fixed zones. */
  locate(image: BinaryImage, userId: string): Promise<FocusBox[] | null>;
}

/**
 * Asks the first text model (vision) for the positions of the focus parts. Positions only: the
 * finder's instructions forbid identifying anyone. Never throws.
 */
export class TextModelFocusLocator implements FocusLocator {
  constructor(
    private readonly deps: { models: ModelSource; textModels: TextModelRegistry; finder: FocusFinder; logger: Logger },
  ) {}

  async locate(image: BinaryImage, userId: string): Promise<FocusBox[] | null> {
    try {
      const [model] = await this.deps.models.list({ capability: 'text' });
      if (!model) return null;
      const adapter = this.deps.textModels.get(model.provider as ProviderId);
      const answer = await adapter.generateJson(
        { providerModelId: model.providerModelId, ...this.deps.finder.request(), images: [image] },
        { signal: AbortSignal.timeout(model.timeoutMs), meta: aiCallMeta(model, userId, 'focus') },
      );
      return this.deps.finder.parse(answer.json);
    } catch (error) {
      this.deps.logger.warn({ err: error }, 'focus measurement failed; fixed text zones used');
      return null;
    }
  }
}
