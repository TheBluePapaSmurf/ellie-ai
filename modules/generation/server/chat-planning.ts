import { AppError, NotFoundError, ValidationError } from '@ellie/core';
import type { ProviderId, TextModelRegistry } from '@ellie/ai-providers';
import type { ModelSource } from '@ellie/mod-models/contracts';
import { OFFER_ERRORS, formatOffer, type ChatScript, type ChatWriter } from '@ellie/mod-prompt-engine/contracts';
import type { ProductReader } from '@ellie/mod-products/contracts';
import type { StoragePort } from '@ellie/storage';
import type { PlanChatInput } from '../contracts';
import { draftWithReview } from './text-draft';
import { aiCallMeta } from '@ellie/mod-ai-usage/contracts';

/**
 * Step 1 of a WhatsApp chat: a text model studies the product (name, brand, description and
 * cover photo) and writes the conversation. Free, a few seconds, nothing stored. The Studio shows
 * it for editing; Daily Drops use it as is.
 */
export class ChatPlanning {
  constructor(
    protected readonly products: ProductReader,
    protected readonly models: ModelSource,
    protected readonly writer: ChatWriter,
    protected readonly textModels: TextModelRegistry,
    protected readonly storage: StoragePort,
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
        const answer = await adapter.generateJson({ providerModelId: model.providerModelId, ...request, images }, { signal: AbortSignal.timeout(model.timeoutMs), meta: aiCallMeta(model, userId, 'chat-plan') });
        return answer.json;
      },
      parse: (json) => this.writer.parse(json, input.language),
      review: (script) => this.writer.review(script, writerInput),
      unavailable: 'The chat couldn’t be written right now. Try again in a moment.',
    });
  }
}
