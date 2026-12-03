import { Inject, Injectable, Optional } from '@nestjs/common';
import { AppError, NotFoundError, ValidationError } from '@ellie/core';
import { isProviderError, type ProviderId, type TextModelRegistry } from '@ellie/ai-providers';
import { MODEL_SOURCE, type ModelSource } from '@ellie/mod-models/contracts';
import { CAROUSEL_PLANNER, OFFER_ERRORS, formatOffer, type CarouselLanguage, type CarouselPlan, type CarouselPlanner, type Offer, type OfferText } from '@ellie/mod-prompt-engine/contracts';
import { PRESET_SOURCE, avatarOptionKeys, type PresetSource } from '@ellie/mod-prompt-library/contracts';
import { BRAND_STYLE_PROVIDER, PRODUCT_READER, type BrandStyleProvider, type ProductReader } from '@ellie/mod-products/contracts';
import { STORAGE, TEXT_MODELS } from '@ellie/nest-kit';
import type { StoragePort } from '@ellie/storage';
import { AVATAR_SOURCE, type AvatarSource, type PlanCarouselInput } from '../contracts';

/**
 * Step 1 of a carousel: a text model studies the product (name, brand, description and cover
 * photo) and writes the 3-slide plan. Free for the user, a few seconds, nothing stored: the
 * plan comes back to the Studio, where it can be edited before any image is paid for.
 */
@Injectable()
export class CarouselPlanningService {
  constructor(
    @Inject(PRODUCT_READER) private readonly products: ProductReader,
    @Inject(MODEL_SOURCE) private readonly models: ModelSource,
    @Inject(CAROUSEL_PLANNER) private readonly planner: CarouselPlanner,
    @Inject(TEXT_MODELS) private readonly textModels: TextModelRegistry,
    @Inject(STORAGE) private readonly storage: StoragePort,
    @Inject(PRESET_SOURCE) private readonly presets: PresetSource,
    @Optional() @Inject(AVATAR_SOURCE) private readonly avatars?: AvatarSource,
    @Optional() @Inject(BRAND_STYLE_PROVIDER) private readonly brandStyles?: BrandStyleProvider,
  ) {}

  async plan(userId: string, input: PlanCarouselInput): Promise<CarouselPlan> {
    const product = await this.products.getForGeneration(userId, input.productId);
    if (!product) throw new NotFoundError('Product', input.productId);
    const [model] = await this.models.list({ capability: 'text' });
    if (!model) throw new AppError('UNAVAILABLE', 'Carousel planning isn’t set up yet. Ask an admin to enable a text model.');

    // First plan for a product: detect its house style now, so the copy and slides match the brand.
    const brandStyle = product.brandStyle ?? (await this.brandStyles?.ensure(userId, product.id)) ?? null;
    const request = this.planner.request({
      product: { ...product, brandStyle },
      language: input.language,
      direction: input.direction,
      avatar: input.avatarId ? await this.describeAvatar(userId, input.avatarId) : null,
      offer: input.offer ? offerText(input.offer, product.priceCents, input.language) : null,
    });
    const cover = product.images[0];
    const images = cover ? [{ mimeType: cover.contentType, data: await this.storage.getObject(cover.storageKey) }] : [];
    const adapter = this.textModels.get(model.provider as ProviderId);

    // One quiet retry: text models occasionally time out under load.
    for (let attempt = 1; ; attempt++) {
      try {
        const answer = await adapter.generateJson({ providerModelId: model.providerModelId, ...request, images }, { signal: AbortSignal.timeout(model.timeoutMs) });
        return this.planner.parse(answer.json, input.language);
      } catch (error) {
        const retryable = (isProviderError(error) && error.retryable) || error instanceof ValidationError;
        if (attempt < 2 && retryable) continue;
        if (error instanceof ValidationError) throw error;
        throw new AppError('UNAVAILABLE', 'The carousel couldn’t be planned right now. Try again in a moment.');
      }
    }
  }

  /** "Mia: Female, 25–34, long wavy hair…" from the avatar's preset labels. */
  private async describeAvatar(userId: string, avatarId: string): Promise<string> {
    const avatar = await this.avatars?.getForGeneration(userId, avatarId);
    if (!avatar) throw new NotFoundError('Avatar', avatarId);
    const labels = new Map((await this.presets.all()).filter((p) => p.category === 'avatars').map((p) => [p.key, p.label]));
    const traits = avatarOptionKeys(avatar.attributes).map((key) => labels.get(key) ?? key);
    if (avatar.kind === 'self') {
      // The seller themself: real photos decide the look, so the persona must not invent one.
      const notes = avatar.notes ? `; ${avatar.notes}` : '';
      return `the seller themself, exactly as in their own photos (${traits.join(', ')}${notes}); describe only their clothing for each scene, never a different look`;
    }
    return traits.length ? `${avatar.name} (${traits.join(', ')})` : avatar.name;
  }
}

/** The offer's exact texts for the planner; refuses an offer the product's price doesn't allow (before paying for planning). */
function offerText(offer: Offer, standardPriceCents: number | null, language: CarouselLanguage): OfferText {
  const result = formatOffer(offer, standardPriceCents, language);
  if (!result.ok) throw new ValidationError(OFFER_ERRORS[result.reason]);
  return result.text;
}
