import { Inject, Injectable } from '@nestjs/common';
import { AppError, NotFoundError, ValidationError } from '@ellie/core';
import type { ProviderId, TextModelRegistry } from '@ellie/ai-providers';
import { MODEL_SOURCE, type ModelSource } from '@ellie/mod-models/contracts';
import { CHAT_WRITER, OFFER_ERRORS, formatOffer, type ChatScript, type ChatWriter } from '@ellie/mod-prompt-engine/contracts';
import { PRODUCT_READER, type ProductReader } from '@ellie/mod-products/contracts';
import { STORAGE, TEXT_MODELS } from '@ellie/nest-kit';
import type { StoragePort } from '@ellie/storage';
import type { PlanChatInput } from '../contracts';
import { draftWithReview } from '../server/text-draft';

/**
 * Step 1 of a WhatsApp chat: a text model studies the product (name, brand, description and
 * cover photo) and writes the conversation. Free, a few seconds, nothing stored: the chat comes
 * back to the Studio, where every message can be edited before any image is paid for.
 */
@Injectable()
export class ChatPlanningService {
  constructor(
    @Inject(PRODUCT_READER) private readonly products: ProductReader,
    @Inject(MODEL_SOURCE) private readonly models: ModelSource,
    @Inject(CHAT_WRITER) private readonly writer: ChatWriter,
    @Inject(TEXT_MODELS) private readonly textModels: TextModelRegistry,
    @Inject(STORAGE) private readonly storage: StoragePort,
  ) {}

  async plan(userId: string, input: PlanChatInput): Promise<ChatScript> {
    const product = await this.products.getForGeneration(userId, input.productId);
    if (!product) throw new NotFoundError('Product', input.productId);
    const [model] = await this.models.list({ capability: 'text' });
    if (!model) throw new AppError('UNAVAILABLE', 'Writing chats isn’t set up yet. Ask an admin to enable a text model.');

    // Refuse an offer the product's price doesn't allow before paying for the text model.
    let offer = null;
    if (input.offer) {
      const result = formatOffer(input.offer, product.priceCents, input.language);
      if (!result.ok) throw new ValidationError(OFFER_ERRORS[result.reason]);
      offer = result.text;
    }
    const writerInput = { product, language: input.language, direction: input.direction, offer };
    const cover = product.images[0];
    const images = cover ? [{ mimeType: cover.contentType, data: await this.storage.getObject(cover.storageKey) }] : [];
    const adapter = this.textModels.get(model.provider as ProviderId);

    // At most two calls: a quiet retry (timeouts, unusable answers) or one rewrite with review notes.
    return draftWithReview({
      ask: async (feedback) => {
        const request = this.writer.request(writerInput, feedback);
        const answer = await adapter.generateJson({ providerModelId: model.providerModelId, ...request, images }, { signal: AbortSignal.timeout(model.timeoutMs) });
        return answer.json;
      },
      parse: (json) => this.writer.parse(json, input.language),
      review: (script) => this.writer.review(script, writerInput),
      unavailable: 'The chat couldn’t be written right now. Try again in a moment.',
    });
  }
}
