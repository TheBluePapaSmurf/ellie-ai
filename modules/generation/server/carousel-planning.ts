import { AppError, NotFoundError, ValidationError } from '@ellie/core';
import type { ProviderId, TextModelRegistry } from '@ellie/ai-providers';
import type { ModelSource } from '@ellie/mod-models/contracts';
import { OFFER_ERRORS, formatOffer, type CarouselLanguage, type CarouselPlan, type CarouselPlanner, type Offer, type OfferText } from '@ellie/mod-prompt-engine/contracts';
import { avatarOptionKeys, type PresetSource } from '@ellie/mod-prompt-library/contracts';
import type { BrandStyleProvider, ProductReader } from '@ellie/mod-products/contracts';
import type { StoragePort } from '@ellie/storage';
import type { AvatarSource, PlanCarouselInput } from '../contracts';
import { draftWithReview } from './text-draft';
import { aiCallMeta } from '@ellie/mod-ai-usage/contracts';

/**
 * Step 1 of a carousel: a text model studies the product (name, brand, description and cover
 * photo) and writes the 3-slide plan. Free for the user, a few seconds, nothing stored: the
 * plan comes back to the Studio, where it can be edited before any image is paid for.
 */
export class CarouselPlanning {
  constructor(
    protected readonly products: ProductReader,
    protected readonly models: ModelSource,
    protected readonly planner: CarouselPlanner,
    protected readonly textModels: TextModelRegistry,
    protected readonly storage: StoragePort,
    protected readonly presets: PresetSource,
    protected readonly avatars?: AvatarSource,
    protected readonly brandStyles?: BrandStyleProvider,
  ) {}

  async plan(userId: string, input: PlanCarouselInput): Promise<CarouselPlan> {
    const product = await this.products.getForGeneration(userId, input.productId);
    if (!product) throw new NotFoundError('Product', input.productId);
    const [model] = await this.models.list({ capability: 'text' });
    if (!model) throw new AppError('UNAVAILABLE', 'Carousel planning isn’t set up yet. Ask an admin to enable a text model.');

    // First plan for a product: detect its house style now, so the copy and slides match the brand.
    const brandStyle = product.brandStyle ?? (await this.brandStyles?.ensure(userId, product.id)) ?? null;
    const planInput = {
      product: { ...product, brandStyle },
      language: input.language,
      direction: input.direction,
      avatar: input.avatarId ? await this.describeAvatar(userId, input.avatarId) : null,
      offer: input.offer ? offerText(input.offer, product.priceCents, input.language) : null,
    };
    const cover = product.images[0];
    const images = cover ? [{ mimeType: cover.contentType, data: await this.storage.getObject(cover.storageKey) }] : [];
    const adapter = this.textModels.get(model.provider as ProviderId);

    // At most two calls: a quiet retry (timeouts under load, unusable answers) or one rewrite with review notes.
    return draftWithReview({
      ask: async (feedback) => {
        const request = this.planner.request(planInput, feedback);
        const answer = await adapter.generateJson({ providerModelId: model.providerModelId, ...request, images }, { signal: AbortSignal.timeout(model.timeoutMs), meta: aiCallMeta(model, userId, 'carousel-plan') });
        return answer.json;
      },
      parse: (json) => this.planner.parse(json, input.language),
      review: (plan) => this.planner.review(plan, planInput),
      unavailable: 'The carousel couldn’t be planned right now. Try again in a moment.',
    });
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
