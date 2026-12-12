import { AppError, NotFoundError, ValidationError } from '@ellie/core';
import type { DbClient } from '@ellie/db';
import type { ProviderId, TextModelRegistry } from '@ellie/ai-providers';
import type { ModelSource } from '@ellie/mod-models/contracts';
import {
  OFFER_ERRORS,
  POST_TEMPLATE_IDS,
  RECENT_HOOKS,
  choosePost,
  isIntimateWear,
  formatOffer,
  formatPrice,
  postLanguage,
  postTemplatePresetKey,
  type CarouselLanguage,
  type Offer,
  type OfferText,
  type PostAngle,
  type PostChoice,
  type PostPlan,
  type PostPlanInput,
  type PostPlanner,
  type PostSlideCount,
  type PostTemplateId,
  type ProductShot,
} from '@ellie/mod-prompt-engine/contracts';
import { avatarOptionKeys, type PresetSource, type PromptPreset } from '@ellie/mod-prompt-library/contracts';
import type { ProductNames, ProductReader } from '@ellie/mod-products/contracts';
import type { StoragePort } from '@ellie/storage';
import type { AvatarSource, PostTemplateDto } from '../contracts';
import { draftWithReview } from './text-draft';
import { aiCallMeta } from '@ellie/mod-ai-usage/contracts';

/** Product photos the planner sees (it only needs to know the product; the image model gets them all). */
const PLANNER_PHOTOS = 2;

export interface PostPlanRequest {
  productId: string;
  language: CarouselLanguage;
  templateId?: PostTemplateId;
  slideCount?: PostSlideCount;
  productShot?: ProductShot;
  /** The hook's story angle; absent = Ellie picks one the template fits. */
  angle?: PostAngle;
  direction?: string;
  avatarId?: string;
  /** The slides' format (default 9:16); Daily Drops ask for 3:4. */
  aspectRatio?: string;
  /** Overrides the product's own offer. */
  offer?: Offer;
  /** Templates allowed for an automatic choice (default: every active one). */
  allowed?: readonly PostTemplateId[];
  /** Random source for the choice (seeded for Daily Drops). */
  rng?: () => number;
}

export interface PlannedPost {
  choice: PostChoice;
  plan: PostPlan;
  language: CarouselLanguage;
  offer: Offer | null;
  /** Version of the template brief used. */
  templateVersion: number;
  plannerVersion: string;
}

/**
 * Step 1 of a post: the CODE chooses template, slide count, product shot and hook angle (unless the user
 * did), then a text model writes the post from the general brief + the template's brief (prompt
 * library `post-templates`), knowing the user's last 30 hooks. Free, nothing stored.
 *
 * A plan that doesn't fit the template is asked for once more (draftWithReview); failing twice is
 * a ValidationError for this post only.
 */
export class PostPlanning {
  constructor(
    protected readonly db: DbClient,
    protected readonly products: ProductReader,
    protected readonly models: ModelSource,
    protected readonly planner: PostPlanner,
    protected readonly textModels: TextModelRegistry,
    protected readonly storage: StoragePort,
    protected readonly presets: PresetSource,
    protected readonly avatars?: AvatarSource,
    /** Fills a product's audience (and short name) when it isn't known yet. */
    protected readonly names?: ProductNames,
  ) {}

  /** Post templates that are switched on (prompt library), in display order. */
  async activeTemplates(): Promise<PostTemplateDto[]> {
    return (await this.templatePresets()).map(({ id, preset }) => ({ id, name: preset.label }));
  }

  async plan(userId: string, request: PostPlanRequest): Promise<PlannedPost> {
    let product = await this.products.getForGeneration(userId, request.productId);
    if (!product) throw new NotFoundError('Product', request.productId);
    // Who wears or uses it decides who may be shown with it; ask once when it isn't known yet.
    if (product.audience === null && this.names) {
      await this.names.ensure(userId, [product.id]);
      product = (await this.products.getForGeneration(userId, request.productId)) ?? product;
    }
    if (product.images.length === 0) throw new ValidationError(`Add at least one photo to “${product.name}” first`);
    const [model] = await this.models.list({ capability: 'text' });
    if (!model) throw new AppError('UNAVAILABLE', 'Post planning isn’t set up yet. Ask an admin to enable a text model.');

    const templates = await this.templatePresets();
    const active = templates.map((t) => t.id).filter((id) => !request.allowed || request.allowed.includes(id));
    if (request.templateId && !templates.some((t) => t.id === request.templateId)) throw new ValidationError('This template is switched off');
    if (!request.templateId && active.length === 0) throw new ValidationError('No post templates are switched on');

    const [previous, recent] = await Promise.all([
      this.db.post.findFirst({ where: { userId, productId: product.id }, orderBy: { createdAt: 'desc' }, select: { templateId: true, angle: true } }),
      this.recentHooks(userId),
    ]);
    const choice = choosePost({
      active,
      previous: previous?.templateId ?? null,
      previousAngle: previous?.angle ?? null,
      audience: product.audience ?? null,
      intimate: isIntimateWear(product),
      requested: { templateId: request.templateId ?? null, slideCount: request.slideCount ?? null, productShot: request.productShot ?? null, angle: request.angle ?? null },
      rng: request.rng ?? Math.random,
    });
    const template = templates.find((t) => t.id === choice.templateId)!;

    // The Studio's/pin's offer wins; otherwise the product's own (empty = no deal in the post).
    const offer = request.offer ?? product.offer ?? null;
    const language = request.language;
    const textLanguage = postLanguage(choice.templateId, language);
    const input: PostPlanInput = {
      choice,
      templatePrompt: template.preset.promptFragment,
      product,
      price: product.priceCents ? formatPrice(product.priceCents, textLanguage) : null,
      offer: offer ? offerText(offer, product.priceCents, textLanguage) : null,
      language,
      recentHooks: recent,
      photoCount: Math.min(PLANNER_PHOTOS, product.images.length),
      ...(request.direction ? { direction: request.direction } : {}),
      ...(request.aspectRatio ? { aspectRatio: request.aspectRatio } : {}),
      avatar: request.avatarId ? await this.describeAvatar(userId, request.avatarId) : null,
    };
    const photos = await Promise.all(
      product.images.slice(0, PLANNER_PHOTOS).map(async (img) => ({ mimeType: img.contentType, data: await this.storage.getObject(img.storageKey) })),
    );
    const adapter = this.textModels.get(model.provider as ProviderId);

    const plan = await draftWithReview({
      ask: async (feedback) => {
        const req = this.planner.request(input, feedback);
        const answer = await adapter.generateJson({ providerModelId: model.providerModelId, ...req, images: photos }, { signal: AbortSignal.timeout(model.timeoutMs), meta: aiCallMeta(model, userId, 'post-plan') });
        return answer.json;
      },
      parse: (json) => this.planner.parse(json, input),
      review: (p) => this.planner.review(p, input),
      unavailable: 'The post couldn’t be written right now. Try again in a moment.',
    });
    return { choice, plan, language, offer, templateVersion: template.preset.version, plannerVersion: this.planner.version };
  }

  /** The user's last hooks, newest first (incl. posts made earlier in the same bulk round or drop). */
  async recentHooks(userId: string): Promise<string[]> {
    const rows = await this.db.post.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: RECENT_HOOKS, select: { hook: true } });
    return rows.map((r) => r.hook);
  }

  private async templatePresets(): Promise<{ id: PostTemplateId; preset: PromptPreset }[]> {
    const presets = (await this.presets.all()).filter((p) => p.category === 'post-templates');
    return POST_TEMPLATE_IDS.flatMap((id) => {
      const preset = presets.find((p) => p.key === postTemplatePresetKey(id));
      return preset ? [{ id, preset }] : [];
    }).sort((a, b) => a.preset.sortOrder - b.preset.sortOrder);
  }

  private async describeAvatar(userId: string, avatarId: string): Promise<string> {
    const avatar = await this.avatars?.getForGeneration(userId, avatarId);
    if (!avatar) throw new NotFoundError('Avatar', avatarId);
    const labels = new Map((await this.presets.all()).filter((p) => p.category === 'avatars').map((p) => [p.key, p.label]));
    const traits = avatarOptionKeys(avatar.attributes).map((key) => labels.get(key) ?? key);
    if (avatar.kind === 'self') return `de verkoper zelf, precies zoals op de eigen foto's (${traits.join(', ')})`;
    return traits.length ? `${avatar.name} (${traits.join(', ')})` : avatar.name;
  }
}

function offerText(offer: Offer, standardPriceCents: number | null, language: CarouselLanguage): OfferText {
  const result = formatOffer(offer, standardPriceCents, language);
  if (!result.ok) throw new ValidationError(OFFER_ERRORS[result.reason]);
  return result.text;
}
