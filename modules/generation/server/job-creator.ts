import { NotFoundError, RateLimitedError, ValidationError, newId } from '@ellie/core';
import type { DbClient } from '@ellie/db';
import type { CreditLedger } from '@ellie/mod-credits/contracts';
import { assertModelSupports, creditCostFor, supportsReferenceRole, type ModelSource, type ModelSpec } from '@ellie/mod-models/contracts';
import { formatOffer, type AvatarSnapshot, type CarouselPlan, type Offer, type PromptBuilder } from '@ellie/mod-prompt-engine/contracts';
import type { PresetSource, PromptPreset } from '@ellie/mod-prompt-library/contracts';
import type { ProductForGeneration, ProductReader } from '@ellie/mod-products/contracts';
import { AVATAR_PORTRAIT_TEMPLATE_ID, PRODUCT_CAROUSEL_TEMPLATE_ID, findTemplate, type TemplateConfig } from '@ellie/mod-templates/contracts';
import { writeOutbox } from '@ellie/queue';
import {
  GENERATION_TOPIC,
  type AvatarForGeneration,
  type AvatarPortraitRequest,
  type AvatarSource,
  type CreateBulkGenerationInput,
  type CreateCarouselInput,
  type CreateGenerationInput,
  type DailyBatchRequest,
  type DailyCarouselRequest,
  type GenerationJobDto,
  type GenerationJobs,
  type GenerationPurpose,
  type GenerationRequester,
  type GenerationSettings,
  MAX_DAILY_BATCH_PRODUCTS,
} from '../contracts';
import type { CarouselPlanning } from './carousel-planning';
import { CAROUSEL_SLIDES, CAROUSEL_SLIDE_ONE_REF, isChained, roleOfSlide, startsBlocked } from '../domain/carousel';
import { IN_FLIGHT_STATUSES, WAITING_STATUSES } from '../domain/lifecycle';
import { staggerOffsetsMs } from '../domain/schedule';
import type { StoredReference } from './generation-processor';
import { refreshJobStatus, type JobViews } from './job-views';

/** Upper bound on queued + running items per user (protects the queue from runaway batches). */
const MAX_ACTIVE_ITEMS_PER_USER = 400;

interface JobLine {
  /** Null for avatar portraits (no product in the image). */
  productId: string | null;
  count: number;
}

interface JobSpec {
  /** Pre-assigned id (avatar portraits); generated otherwise. */
  id?: string;
  type: 'single' | 'bulk' | 'carousel';
  purpose: GenerationPurpose;
  subjectId: string | null;
  settings: GenerationSettings;
  lines: JobLine[];
  /** Avatar used in the prompt (person templates, portraits). */
  avatar: AvatarForGeneration | null;
  /** Carousels: the approved plan; slide = item index. */
  carousel?: { plan: CarouselPlan; chained: boolean; offer?: Offer };
}

export interface JobCreatorDeps {
  db: DbClient;
  ledger: CreditLedger;
  models: ModelSource;
  products: ProductReader;
  presets: PresetSource;
  prompts: PromptBuilder;
  views: JobViews;
  avatars?: AvatarSource;
  /** Needed for Daily Drop carousels (planned by the text model). */
  carouselPlanner?: CarouselPlanning;
}

/**
 * Every way a generation job is created (Studio single/bulk/carousel, avatar portraits, Daily
 * Drops) and read/cancelled. Framework-free, so the API (Nest) and the worker (Daily Drops) share
 * ONE creation path.
 */
export class JobCreator implements GenerationRequester, GenerationJobs {
  protected readonly db: DbClient;
  protected readonly ledger: CreditLedger;
  protected readonly models: ModelSource;
  protected readonly products: ProductReader;
  protected readonly presets: PresetSource;
  protected readonly prompts: PromptBuilder;
  protected readonly views: JobViews;
  protected readonly avatars?: AvatarSource;
  protected readonly carouselPlanner?: CarouselPlanning;

  constructor(deps: JobCreatorDeps) {
    this.db = deps.db;
    this.ledger = deps.ledger;
    this.models = deps.models;
    this.products = deps.products;
    this.presets = deps.presets;
    this.prompts = deps.prompts;
    this.views = deps.views;
    this.avatars = deps.avatars;
    this.carouselPlanner = deps.carouselPlanner;
  }

  async create(userId: string, input: CreateGenerationInput): Promise<GenerationJobDto> {
    const avatar = await this.loadAvatar(userId, input);
    return this.createJob(userId, { type: 'single', purpose: 'content', subjectId: null, settings: input, lines: [{ productId: input.productId, count: input.count }], avatar });
  }

  async createBulk(userId: string, input: CreateBulkGenerationInput): Promise<GenerationJobDto> {
    const avatar = await this.loadAvatar(userId, input);
    return this.createJob(userId, { type: 'bulk', purpose: 'content', subjectId: null, settings: input, lines: input.products, avatar });
  }

  /**
   * A product carousel: three slides from an approved plan. Without a saved avatar, slides 2–3
   * wait for slide 1 and reuse its person (see domain/carousel.ts).
   */
  async createCarousel(
    userId: string,
    input: CreateCarouselInput,
    options: { id?: string; purpose?: GenerationPurpose } = {},
  ): Promise<GenerationJobDto> {
    const model = await this.models.get(input.modelKey).catch(() => {
      throw new ValidationError('Choose an available model');
    });
    const settings: GenerationSettings = {
      templateId: PRODUCT_CAROUSEL_TEMPLATE_ID,
      modelKey: input.modelKey,
      quality: model.qualityOptions[0]?.key ?? 'standard',
      aspectRatio: input.aspectRatio,
      text: { mode: 'none' },
      overrides: input.overrides,
      ...(input.avatarId ? { avatarId: input.avatarId } : {}),
      ...(input.selfConsent ? { selfConsent: input.selfConsent } : {}),
    };
    const avatar = await this.loadAvatar(userId, settings);
    return this.createJob(userId, {
      ...(options.id ? { id: options.id } : {}),
      type: 'carousel',
      purpose: options.purpose ?? 'content',
      subjectId: null,
      settings,
      lines: [{ productId: input.productId, count: CAROUSEL_SLIDES }],
      avatar,
      carousel: { plan: input.plan, chained: isChained(Boolean(avatar)), ...(input.offer ? { offer: input.offer } : {}) },
    });
  }

  /** Avatar Studio: one identity portrait, through the regular pipeline (credits, outbox, recovery). */
  async requestAvatarPortrait(request: AvatarPortraitRequest): Promise<{ jobId: string; creditCost: number }> {
    const job = await this.createJob(request.userId, {
      id: request.jobId,
      type: 'single',
      purpose: 'avatar',
      subjectId: request.avatarId,
      settings: {
        templateId: AVATAR_PORTRAIT_TEMPLATE_ID,
        modelKey: request.modelKey,
        quality: request.quality,
        aspectRatio: '3:4',
        text: { mode: 'none' },
      },
      lines: [{ productId: null, count: 1 }],
      avatar: { id: request.avatarId, kind: request.kind, name: request.name, notes: request.notes, attributes: request.attributes, photos: request.photos, portrait: null },
    });
    return { jobId: job.id, creditCost: job.creditCost };
  }

  /**
   * Daily Drops: one image per product with one template, in the regular pipeline. The images are
   * stored as `daily` assets (not in the library); the daily module deletes them after 24 hours.
   */
  async requestDailyBatch(request: DailyBatchRequest): Promise<{ jobId: string; creditCost: number }> {
    const ids = [...new Set(request.productIds)];
    if (ids.length === 0 || ids.length > MAX_DAILY_BATCH_PRODUCTS) throw new ValidationError(`A Daily Drop job has 1 to ${MAX_DAILY_BATCH_PRODUCTS} products`);
    const template = findTemplate(request.templateId);
    if (!template) throw new ValidationError('Choose a template');
    const model = await this.models.get(request.modelKey).catch(() => {
      throw new ValidationError('Choose an available model');
    });
    const settings: GenerationSettings = {
      templateId: template.id,
      modelKey: model.key,
      quality: model.qualityOptions[0]?.key ?? 'standard',
      aspectRatio: aspectRatioFor(model, template.recommendedAspectRatio),
      text: request.text,
      ...(request.avatarId && template.acceptsAvatar ? { avatarId: request.avatarId } : {}),
    };
    const avatar = await this.loadDailyAvatar(request.userId, settings);
    const job = await this.createJob(request.userId, {
      id: request.jobId,
      type: 'bulk',
      purpose: 'daily',
      subjectId: null,
      settings,
      lines: ids.map((productId) => ({ productId, count: 1 })),
      avatar,
    });
    return { jobId: job.id, creditCost: job.creditCost };
  }

  /** Daily Drops: a carousel without the Studio's review step (the text model plans, the plan is used as is). */
  async requestDailyCarousel(request: DailyCarouselRequest): Promise<{ jobId: string; creditCost: number }> {
    const model = await this.models.get(request.modelKey).catch(() => {
      throw new ValidationError('Choose an available model');
    });
    if (!this.carouselPlanner) throw new ValidationError('Carousels are not available');
    const carouselTemplate = findTemplate(PRODUCT_CAROUSEL_TEMPLATE_ID)!;
    const avatarId = (await this.loadDailyAvatar(request.userId, { avatarId: request.avatarId } as GenerationSettings))?.id;
    const plan = await this.carouselPlanner.plan(request.userId, {
      productId: request.productId,
      language: request.language,
      ...(avatarId ? { avatarId } : {}),
      ...(request.offer ? { offer: request.offer } : {}),
    });
    const job = await this.createCarousel(
      request.userId,
      {
        productId: request.productId,
        plan,
        modelKey: model.key,
        aspectRatio: aspectRatioFor(model, carouselTemplate.recommendedAspectRatio),
        ...(avatarId ? { avatarId } : {}),
        ...(request.offer ? { offer: request.offer } : {}),
      },
      { id: request.jobId, purpose: 'daily' },
    );
    return { jobId: job.id, creditCost: job.creditCost };
  }

  /** Nobody confirms "this avatar is me" for an automatic run, so Daily Drops only use fictional avatars. */
  private async loadDailyAvatar(userId: string, settings: GenerationSettings): Promise<AvatarForGeneration | null> {
    if (!settings.avatarId) return null;
    const avatar = await this.avatars?.getForGeneration(userId, settings.avatarId);
    if (avatar?.kind === 'self') throw new ValidationError('Daily Drops can’t use your own avatar: choose a fictional one');
    return this.loadAvatar(userId, settings);
  }

  /**
   * One path for every job. Validates everything up front (template, model, products, avatar,
   * prompts), then in ONE transaction: reserves credits, creates the job + items and writes
   * outbox messages (staggered for large batches). All of it happens, or none of it.
   */
  private async createJob(userId: string, job: JobSpec): Promise<GenerationJobDto> {
    const { settings, lines } = job;
    const template = findTemplate(settings.templateId);
    if (!template) throw new ValidationError('Choose a template');
    if (job.purpose !== 'avatar' && !template.listed && !job.carousel) throw new ValidationError('Choose a template');
    const model = await this.models.get(settings.modelKey).catch(() => {
      throw new ValidationError('Choose an available model');
    });
    assertModelSupports(model, { aspectRatio: settings.aspectRatio, quality: settings.quality });
    if (job.avatar?.kind === 'self' && !supportsReferenceRole(model, 'AVATAR_IDENTITY_REFERENCE')) {
      throw new ValidationError(`${model.displayName} can’t keep your face. Choose a model that supports your own avatar.`);
    }
    const costPerImage = creditCostFor(model, settings.quality);
    const total = lines.reduce((sum, line) => sum + line.count, 0);

    const [products, presets, active] = await Promise.all([
      Promise.all(lines.map((line) => (line.productId ? this.products.getForGeneration(userId, line.productId) : null))),
      this.presets.all(),
      this.db.generationItem.count({ where: { userId, status: { in: [...WAITING_STATUSES, ...IN_FLIGHT_STATUSES] } } }),
    ]);
    products.forEach((product, i) => {
      if (!lines[i]!.productId) return;
      if (!product) throw new NotFoundError('Product', lines[i]!.productId!);
      if (product.images.length === 0) throw new ValidationError(`Add at least one photo to “${product.name}” first`);
      assertOfferFits(settings.text, product);
    });
    if (settings.text.offer?.price.kind === 'sale' && lines.length > 1) {
      throw new ValidationError('A sale price belongs to one product: use a percentage discount for several products');
    }
    if (active + total > MAX_ACTIVE_ITEMS_PER_USER) throw new RateLimitedError(60);

    const jobId = job.id ?? newId();
    let index = 0;
    const items = lines.flatMap((line, lineNo) => {
      const product = products[lineNo] ?? null;
      return Array.from({ length: line.count }, (_, variation) =>
        this.planItem({ product, avatar: job.avatar, settings, template, model, presets, carousel: job.carousel }, {
          index: index++,
          // Seed per product: adding another product to a batch doesn't change this product's shots.
          variation: { index: variation, seed: `${jobId}:${product?.id ?? 'none'}` },
        }),
      );
    });
    const offsets = staggerOffsetsMs(items.length, model.rateLimitRpm, model.maxConcurrency);
    const now = Date.now();

    await this.db.$transaction(async (tx) => {
      await this.ledger.reserve(tx, userId, items.map((item) => ({ referenceId: item.id, amount: costPerImage })));
      await tx.generationJob.create({
        data: {
          id: jobId,
          userId,
          type: job.type,
          purpose: job.purpose,
          subjectId: job.subjectId,
          avatarId: job.purpose !== 'avatar' ? (job.avatar?.id ?? null) : null,
          status: 'queued',
          templateId: template.id,
          templateVersion: template.version,
          modelKey: model.key,
          productId: lines.length === 1 ? lines[0]!.productId : null,
          aspectRatio: settings.aspectRatio,
          quality: settings.quality,
          textMode: settings.text.mode,
          settings: { ...settings, lines, ...(job.carousel ? { carousel: job.carousel } : {}) } as object,
          itemCount: items.length,
          creditCost: costPerImage * items.length,
        },
      });
      await tx.generationItem.createMany({
        data: items.map((item) => ({
          id: item.id,
          jobId,
          userId,
          index: item.index,
          productId: item.productId,
          status: item.blocked ? 'blocked' : 'queued',
          promptSpec: item.spec as object,
          references: item.references as object,
          creditCost: costPerImage,
        })),
      });
      // Blocked items get their message when they are released (carousel slide 1 succeeded).
      await writeOutbox(
        tx,
        items.flatMap((item, i) =>
          item.blocked ? [] : [{ topic: GENERATION_TOPIC, dedupeKey: item.id, payload: { itemId: item.id }, availableAt: new Date(now + offsets[i]!) }],
        ),
      );
    });

    return (await this.views.job(userId, jobId))!;
  }

  private planItem(
    ctx: {
      product: ProductForGeneration | null;
      avatar: AvatarForGeneration | null;
      settings: GenerationSettings;
      template: TemplateConfig;
      model: ModelSpec;
      presets: PromptPreset[];
      carousel?: { plan: CarouselPlan; chained: boolean; offer?: Offer };
    },
    position: { index: number; variation: { index: number; seed: string } },
  ) {
    const { product, avatar, settings, carousel } = ctx;
    const blocked = carousel ? startsBlocked(position.index, carousel.chained) : false;
    const avatarSnapshot: AvatarSnapshot | null = avatar
      ? {
          name: avatar.name,
          attributes: avatar.attributes,
          referenceImageId: avatar.portrait?.imageId ?? null,
          kind: avatar.kind,
          notes: avatar.notes,
          identityPhotoIds: avatar.photos.map((p) => p.imageId),
        }
      : blocked
        ? { name: 'slide 1', attributes: {}, referenceImageId: CAROUSEL_SLIDE_ONE_REF }
        : null;
    const spec = this.prompts.build(
      {
        template: ctx.template,
        model: ctx.model,
        product: product
          ? {
              name: product.name,
              brand: product.brand,
              description: product.description,
              brandStyle: product.brandStyle,
              priceCents: product.priceCents,
              referenceImageIds: product.images.map((img) => img.id),
            }
          : null,
        avatar: avatarSnapshot,
        aspectRatio: settings.aspectRatio,
        quality: settings.quality,
        text: settings.text,
        overrides: settings.overrides,
        brief: settings.prompt || undefined,
        ...(carousel ? { slide: { role: roleOfSlide(position.index), plan: carousel.plan, ...(carousel.offer ? { offer: carousel.offer } : {}) } } : {}),
        variation: position.variation,
      },
      ctx.presets,
    );

    // Every image the prompt refers to must resolve to a stored file.
    const images = new Map<string, { storageKey: string; contentType: string }>(
      (product?.images ?? []).map((img) => [img.id, img]),
    );
    if (avatar?.portrait) images.set(avatar.portrait.imageId, avatar.portrait);
    for (const photo of avatar?.photos ?? []) images.set(photo.imageId, photo);
    // Filled in with slide 1's image when this slide is released (GenerationProcessor).
    if (blocked) images.set(CAROUSEL_SLIDE_ONE_REF, { storageKey: '', contentType: 'image/png' });
    const references: StoredReference[] = spec.references.map((ref) => {
      const image = images.get(ref.imageId);
      if (!image) throw new ValidationError('A reference photo is missing');
      return { role: ref.role, imageId: ref.imageId, storageKey: image.storageKey, contentType: image.contentType };
    });
    return { id: newId(), index: position.index, productId: product?.id ?? null, spec, references, blocked };
  }

  /** Person templates may use a saved avatar; it must have its portrait before it can be used. */
  private async loadAvatar(userId: string, settings: GenerationSettings): Promise<AvatarForGeneration | null> {
    if (!settings.avatarId) return null;
    if (!this.avatars) throw new ValidationError('Avatars are not available');
    const avatar = await this.avatars.getForGeneration(userId, settings.avatarId);
    if (!avatar) throw new NotFoundError('Avatar', settings.avatarId);
    if (!avatar.portrait) throw new ValidationError(`“${avatar.name}” is still being created. Try again in a moment.`);
    // Someone's real likeness: they confirm it's them every time it's used.
    if (avatar.kind === 'self' && settings.selfConsent !== true) throw new ValidationError('Confirm that this avatar is you');
    return avatar;
  }

  async get(userId: string, jobId: string): Promise<GenerationJobDto> {
    const job = await this.views.job(userId, jobId);
    if (!job) throw new NotFoundError('Generation', jobId);
    return job;
  }

  /** GenerationJobs port (daily drops). */
  jobs(userId: string, jobIds: readonly string[]): Promise<GenerationJobDto[]> {
    return this.views.jobsByIds(userId, jobIds);
  }

  recent(userId: string): Promise<GenerationJobDto[]> {
    return this.views.recentJobs(userId, 10);
  }

  /** Cancels items that haven't started; their credits are released in one batch. Running items finish. */
  async cancel(userId: string, jobId: string): Promise<GenerationJobDto> {
    await this.db.$transaction(async (tx) => {
      const job = await tx.generationJob.findFirst({ where: { id: jobId, userId }, select: { id: true } });
      if (!job) throw new NotFoundError('Generation', jobId);
      const queued = await tx.$queryRaw<{ id: string }[]>`
        UPDATE generation_items SET status = 'cancelled', finished_at = now(), updated_at = now()
        WHERE job_id = ${jobId}::uuid AND status IN ('queued', 'blocked')
        RETURNING id`;
      await this.ledger.releaseMany(tx, queued.map((item) => item.id));
      await refreshJobStatus(tx, jobId);
    });
    return this.get(userId, jobId);
  }
}

/** The template's own aspect ratio when the model has it; otherwise the model's first (Daily Drops pick for the user). */
function aspectRatioFor(model: ModelSpec, preferred: string): string {
  return (model.aspectRatios as readonly string[]).includes(preferred) ? preferred : (model.aspectRatios[0] ?? preferred);
}

/** Names the product when its price doesn't fit the chosen offer (clearer than the engine's generic message in bulk). */
function assertOfferFits(text: GenerationSettings['text'], product: ProductForGeneration): void {
  if (text.mode === 'none' || !text.offer) return;
  const result = formatOffer(text.offer, product.priceCents, text.language ?? 'nl');
  if (result.ok) return;
  throw new ValidationError(
    result.reason === 'needs-price'
      ? `Set a standard price on “${product.name}” first (product page)`
      : `The sale price must be lower than the standard price of “${product.name}”`,
  );
}
