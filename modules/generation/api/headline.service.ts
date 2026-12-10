import { Inject, Injectable } from '@nestjs/common';
import { AppError, NotFoundError } from '@ellie/core';
import type { ProviderId, TextModelRegistry } from '@ellie/ai-providers';
import { MODEL_SOURCE, type ModelSource } from '@ellie/mod-models/contracts';
import { HEADLINE_WRITER, type HeadlineWriter } from '@ellie/mod-prompt-engine/contracts';
import { PRODUCT_READER, type ProductReader } from '@ellie/mod-products/contracts';
import { TEXT_MODELS } from '@ellie/nest-kit';
import type { HeadlineSuggestionsDto, SuggestHeadlinesInput } from '../contracts';
import { draftWithReview } from '../server/text-draft';
import { aiCallMeta } from '@ellie/mod-ai-usage/contracts';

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

    const writerInput = { product, language: input.language };
    const adapter = this.textModels.get(model.provider as ProviderId);
    // At most two calls: a quiet retry (timeouts, off-format answers) or one rewrite with review notes.
    const headlines = await draftWithReview({
      ask: async (feedback) => {
        const request = this.writer.request(writerInput, feedback);
        const answer = await adapter.generateJson({ providerModelId: model.providerModelId, ...request }, { signal: AbortSignal.timeout(model.timeoutMs), meta: aiCallMeta(model, userId, 'headline') });
        return answer.json;
      },
      parse: (json) => this.writer.parse(json),
      review: (draft) => this.writer.review(draft, writerInput),
      unavailable: 'No headline could be written right now. Try again in a moment.',
    });
    return { headlines };
  }
}
