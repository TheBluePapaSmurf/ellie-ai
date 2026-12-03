import { Inject, Injectable } from '@nestjs/common';
import { AppError, NotFoundError, ValidationError } from '@ellie/core';
import { isProviderError, type ProviderId, type TextModelRegistry } from '@ellie/ai-providers';
import { MODEL_SOURCE, type ModelSource } from '@ellie/mod-models/contracts';
import { HEADLINE_WRITER, type HeadlineWriter } from '@ellie/mod-prompt-engine/contracts';
import { PRODUCT_READER, type ProductReader } from '@ellie/mod-products/contracts';
import { TEXT_MODELS } from '@ellie/nest-kit';
import type { HeadlineSuggestionsDto, SuggestHeadlinesInput } from '../contracts';

/**
 * The Studio's "write a headline for me" button: a text model reads the product name and
 * description and suggests short problem-question headlines. Free, a few seconds, nothing stored.
 */
@Injectable()
export class HeadlineService {
  constructor(
    @Inject(PRODUCT_READER) private readonly products: ProductReader,
    @Inject(MODEL_SOURCE) private readonly models: ModelSource,
    @Inject(HEADLINE_WRITER) private readonly writer: HeadlineWriter,
    @Inject(TEXT_MODELS) private readonly textModels: TextModelRegistry,
  ) {}

  async suggest(userId: string, input: SuggestHeadlinesInput): Promise<HeadlineSuggestionsDto> {
    const product = await this.products.getForGeneration(userId, input.productId);
    if (!product) throw new NotFoundError('Product', input.productId);
    const [model] = await this.models.list({ capability: 'text' });
    if (!model) throw new AppError('UNAVAILABLE', 'Headline suggestions aren’t set up yet. Ask an admin to enable a text model.');

    const request = this.writer.request({ product, language: input.language });
    const adapter = this.textModels.get(model.provider as ProviderId);
    // One quiet retry: text models occasionally time out or answer off-format.
    for (let attempt = 1; ; attempt++) {
      try {
        const answer = await adapter.generateJson({ providerModelId: model.providerModelId, ...request }, { signal: AbortSignal.timeout(model.timeoutMs) });
        return { headlines: this.writer.parse(answer.json) };
      } catch (error) {
        const retryable = (isProviderError(error) && error.retryable) || error instanceof ValidationError;
        if (attempt < 2 && retryable) continue;
        if (error instanceof ValidationError) throw error;
        throw new AppError('UNAVAILABLE', 'No headline could be written right now. Try again in a moment.');
      }
    }
  }
}
