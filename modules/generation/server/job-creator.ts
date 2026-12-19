import { NotFoundError, RateLimitedError, ValidationError, newId } from '@ellie/core';
import type { DbClient } from '@ellie/db';
import { roundCredits, type CreditLedger, type CreditPricer } from '@ellie/mod-credits/contracts';
import type { MediaAssetReader } from '@ellie/mod-media/contracts';
import type { AiCostEstimator } from '@ellie/mod-ai-usage/contracts';
import { assertModelSupports, supportsReferenceRole, type Delivery, type ModelSource, type ModelSpec } from '@ellie/mod-models/contracts';
import {
  formatOffer,
  postSlideShapes,
  seasonFor,
  seededChoiceRng,
  splitPostCaption,
  type AvatarSnapshot,
  type CarouselPlan,
  type ChatScript,
  type Offer,
  type PromptBuilder,
  type PromptSpec,
  type SlideTextMode,
} from '@ellie/mod-prompt-engine/contracts';
import type { PresetSource, PromptPreset } from '@ellie/mod-prompt-library/contracts';
import type { ProductForGeneration, ProductReader } from '@ellie/mod-products/contracts';
import {
  AVATAR_PORTRAIT_TEMPLATE_ID,
  POST_SLIDE_TEMPLATE_ID,
  PRODUCT_CAROUSEL_TEMPLATE_ID,
  WHATSAPP_CHAT_TEMPLATE_ID,
  customTemplateProblem,
  customTemplateRowId,
  findTemplate,
  type CustomTemplateForGeneration,
  type CustomTemplateSource,
  type TemplateConfig,
} from '@ellie/mod-templates/contracts';
import { writeOutbox } from '@ellie/queue';
import {
  FREE_REVISIONS_PER_IMAGE,
  GENERATION_TOPIC,
  type AvatarForGeneration,
  type AvatarPortraitRequest,
  type AvatarSource,
  type CreateBulkGenerationInput,
  type CreateCarouselInput,
  type CreateChatInput,
  type CreatePostInput,
  type CreateGenerationInput,
  type CreateRevisionInput,
  type CreateTemplateTestInput,
  type DailyBatchRequest,
  type DailyCarouselRequest,
  type DailyChatRequest,
  type DailyCustomRequest,
  type DailyPostRequest,
  type DailyPostResult,
  type GenerationJobDto,
  type GenerationJobs,
  type GenerationPurpose,
  type GenerationRequester,
  type GenerationSettings,
  DAILY_ASPECT_RATIO,
  DAILY_CHAT_ASPECT_RATIO,
  MAX_DAILY_BATCH_PRODUCTS,
  POST_ASPECT_RATIO,
} from '../contracts';
import type { CarouselPlanning } from './carousel-planning';
import type { ChatPlanning } from './chat-planning';
import type { PlannedPost, PostPlanning } from './post-planning';
import { CAROUSEL_SLIDES, CAROUSEL_SLIDE_ONE_REF, isChained, roleOfSlide, startsBlocked } from '../domain/carousel';
import { IN_FLIGHT_STATUSES, WAITING_STATUSES } from '../domain/lifecycle';
import { countsAsRevision } from '../domain/revisions';
import { staggerOffsetsMs } from '../domain/schedule';
import type { StoredReference } from './generation-processor';
import { refreshJobStatus, type JobViews } from './job-views';


/** Upper bound on queued + running items per user (protects the queue from runaway batches). */
const MAX_ACTIVE_ITEMS_PER_USER = 400;

interface JobLine {
  /** Null for avatar portraits (no product in the image). */
  productId: string | null;
  count: number;
  /** Daily Drops: this product's own on-image headline (replaces the job's headline for its items). */
  headline?: string;
}

interface JobSpec {
  /** Pre-assigned id (avatar portraits); generated otherwise. */
  id?: string;
  type: 'single' | 'bulk' | 'carousel' | 'chat' | 'post';
  purpose: GenerationPurpose;
  subjectId: string | null;
  settings: GenerationSettings;
  /** Bulk and carousels may use the provider batch API (half price); everything else is direct. */
  delivery?: Delivery;
  lines: JobLine[];
  /** Avatar used in the prompt (person templates, portraits). */
  avatar: AvatarForGeneration | null;
  /** Carousels: the approved plan; slide = item index. */
  carousel?: { plan: CarouselPlan; chained: boolean; offer?: Offer; textMode: SlideTextMode };
  /** WhatsApp chats: the approved conversation; every item draws the same chat. */
  chat?: { script: ChatScript; offer?: Offer };
  /** Post templates: the post (slide = item index); stored as a `posts` row in the same transaction. */
  post?: PostJob;
  /** The user's own template, when the caller already loaded it. */
  custom?: CustomTemplateForGeneration;
  /** The user's own carousel template: slide = item index, each with its own prompt. `chained` = later slides wait for slide 1's person. */
  customSlides?: { chained: boolean };
  /** Own templates in Daily Drops and test runs: the image model gets the user's prompt alone (`PromptInput.custom.promptOnly`). */
  promptOnly?: boolean;
}

interface PostJob {
  planned: PlannedPost;
  /** Bulk post batch, if any. */
  batchId?: string;
}

export interface JobCreatorDeps {
  db: DbClient;
  ledger: CreditLedger;
  models: ModelSource;
  products: ProductReader;
  presets: PresetSource;
  prompts: PromptBuilder;
  views: JobViews;
  assets: MediaAssetReader;
  /** Up-front cost of an image (recent average + headroom): what a hold reserves. */
  costs: AiCostEstimator;
  /** Converts that cost into credits (the admin's credit value). */
  pricer: CreditPricer;
  avatars?: AvatarSource;
  /** Needed for Daily Drop carousels (planned by the text model). */
  carouselPlanner?: CarouselPlanning;
  /** Needed for Daily Drop WhatsApp chats (written by the text model). */
  chatPlanner?: ChatPlanning;
  /** Needed for posts made without a Studio review (Daily Drops, bulk post batches). */
  postPlanner?: PostPlanning;
  /** The user's own templates (Studio single/bulk images, template test runs, Daily Drops). */
  customTemplates?: CustomTemplateSource;
}

/**
 * Every way a generation job is created (Studio single/bulk/carousel/chat, revisions, avatar
 * portraits, Daily Drops) and read/cancelled. Framework-free, so the API (Nest) and the worker
 * (Daily Drops) share ONE creation path.
 */
export class JobCreator implements GenerationRequester, GenerationJobs {
  protected readonly db: DbClient;
  protected readonly ledger: CreditLedger;
  protected readonly models: ModelSource;
  protected readonly products: ProductReader;
  protected readonly presets: PresetSource;
  protected readonly prompts: PromptBuilder;
  protected readonly views: JobViews;
  protected readonly assets: MediaAssetReader;
  protected readonly costs: AiCostEstimator;
  protected readonly pricer: CreditPricer;
  protected readonly avatars?: AvatarSource;
  protected readonly carouselPlanner?: CarouselPlanning;
  protected readonly chatPlanner?: ChatPlanning;
  protected readonly postPlanner?: PostPlanning;
  protected readonly customTemplates?: CustomTemplateSource;

  constructor(deps: JobCreatorDeps) {
    this.db = deps.db;
    this.ledger = deps.ledger;
    this.models = deps.models;
    this.products = deps.products;
    this.presets = deps.presets;
    this.prompts = deps.prompts;
    this.views = deps.views;
    this.assets = deps.assets;
    this.costs = deps.costs;
    this.pricer = deps.pricer;
    this.avatars = deps.avatars;
    this.carouselPlanner = deps.carouselPlanner;
    this.chatPlanner = deps.chatPlanner;
    this.postPlanner = deps.postPlanner;
    this.customTemplates = deps.customTemplates;
  }

  async create(userId: string, input: CreateGenerationInput): Promise<GenerationJobDto> {
    const avatar = await this.loadAvatar(userId, input);
    return this.createJob(userId, { type: 'single', purpose: 'content', subjectId: null, settings: input, lines: [{ productId: input.productId, count: input.count }], avatar });
  }

  async createBulk(userId: string, input: CreateBulkGenerationInput): Promise<GenerationJobDto> {
    const avatar = await this.loadAvatar(userId, input);
    const { delivery, ...settings } = input;
    return this.createJob(userId, { type: 'bulk', purpose: 'content', subjectId: null, settings, lines: input.products, avatar, delivery });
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
      delivery: input.delivery,
      carousel: { plan: input.plan, chained: isChained(Boolean(avatar)), textMode: input.textMode, ...(input.offer ? { offer: input.offer } : {}) },
    });
  }

  /** A WhatsApp-style chat screenshot of an approved conversation; `count` versions of it. */
  async createChat(userId: string, input: CreateChatInput, options: { id?: string; purpose?: GenerationPurpose; delivery?: Delivery } = {}): Promise<GenerationJobDto> {
    const model = await this.models.get(input.modelKey).catch(() => {
      throw new ValidationError('Choose an available model');
    });
    return this.createJob(userId, {
      ...(options.id ? { id: options.id } : {}),
      type: 'chat',
      purpose: options.purpose ?? 'content',
      subjectId: null,
      settings: {
        templateId: WHATSAPP_CHAT_TEMPLATE_ID,
        modelKey: input.modelKey,
        quality: model.qualityOptions[0]?.key ?? 'standard',
        aspectRatio: input.aspectRatio,
        // The image model draws the chat's words itself (no editor overlay).
        text: { mode: 'none' },
      },
      lines: [{ productId: input.productId, count: input.count }],
      avatar: null,
      ...(options.delivery ? { delivery: options.delivery } : {}),
      chat: { script: input.script, ...(input.offer ? { offer: input.offer } : {}) },
    });
  }

  /**
   * A post of a post template (2 or 3 slides) from an approved plan. Slides that build on slide 1
   * (the same person without a saved avatar, or an edit of the same room) wait for it; chat
   * slides are drawn by Ellie and cost nothing.
   */
  async createPost(
    userId: string,
    input: CreatePostInput & { templateVersion?: number; plannerVersion?: string },
    options: { id?: string; purpose?: GenerationPurpose; batchId?: string } = {},
  ): Promise<GenerationJobDto> {
    const model = await this.models.get(input.modelKey).catch(() => {
      throw new ValidationError('Choose an available model');
    });
    const settings: GenerationSettings = {
      templateId: POST_SLIDE_TEMPLATE_ID,
      modelKey: model.key,
      quality: model.qualityOptions[0]?.key ?? 'standard',
      aspectRatio: aspectRatioFor(model, postAspectRatio(options.purpose)),
      text: { mode: 'none' },
      ...(input.avatarId ? { avatarId: input.avatarId } : {}),
      ...(input.selfConsent ? { selfConsent: input.selfConsent } : {}),
    };
    const avatar = options.purpose === 'daily' ? await this.loadDailyAvatar(userId, settings) : await this.loadAvatar(userId, settings);
    const planned: PlannedPost = {
      choice: input.choice,
      plan: input.plan,
      language: input.language,
      offer: input.offer ?? null,
      templateVersion: input.templateVersion ?? 0,
      plannerVersion: input.plannerVersion ?? 'studio',
    };
    return this.createJob(userId, {
      ...(options.id ? { id: options.id } : {}),
      type: 'post',
      purpose: options.purpose ?? 'content',
      subjectId: null,
      settings,
      lines: [{ productId: input.productId, count: input.choice.slideCount }],
      avatar,
      delivery: input.delivery,
      post: { planned, ...(options.batchId ? { batchId: options.batchId } : {}) },
    });
  }

  /** Daily Drops and bulk batches: choose, write (used as is) and make one post. */
  async planAndCreatePost(
    userId: string,
    request: { productId: string; modelKey: string; language: DailyPostRequest['language']; templateId?: DailyPostRequest['templateId']; allowed?: DailyPostRequest['templateId'][]; avatarId?: string; selfConsent?: true; offer?: Offer; direction?: string; delivery?: Delivery; rng?: () => number },
    options: { id?: string; purpose?: GenerationPurpose; batchId?: string } = {},
  ): Promise<{ job: GenerationJobDto; planned: PlannedPost }> {
    if (!this.postPlanner) throw new ValidationError('Posts are not available');
    const planned = await this.postPlanner.plan(userId, {
      productId: request.productId,
      aspectRatio: postAspectRatio(options.purpose),
      language: request.language,
      ...(request.templateId ? { templateId: request.templateId } : {}),
      ...(request.allowed ? { allowed: request.allowed } : {}),
      ...(request.avatarId ? { avatarId: request.avatarId } : {}),
      ...(request.offer ? { offer: request.offer } : {}),
      ...(request.direction ? { direction: request.direction } : {}),
      ...(request.rng ? { rng: request.rng } : {}),
    });
    const job = await this.createPost(
      userId,
      {
        productId: request.productId,
        choice: planned.choice,
        plan: planned.plan,
        language: planned.language,
        modelKey: request.modelKey,
        delivery: request.delivery ?? 'direct',
        templateVersion: planned.templateVersion,
        plannerVersion: planned.plannerVersion,
        ...(planned.offer ? { offer: planned.offer } : {}),
        ...(request.avatarId ? { avatarId: request.avatarId } : {}),
        ...(request.selfConsent ? { selfConsent: request.selfConsent } : {}),
      },
      options,
    );
    return { job, planned };
  }

  async activePostTemplates(): Promise<DailyPostRequest['templateId'][]> {
    return this.postPlanner ? (await this.postPlanner.activeTemplates()).map((t) => t.id) : [];
  }

  /** Daily Drops: the run already chose the template; slide count and product shot are seeded per entry. */
  async requestDailyPost(request: DailyPostRequest): Promise<DailyPostResult> {
    const { job, planned } = await this.planAndCreatePost(
      request.userId,
      {
        productId: request.productId,
        modelKey: request.modelKey,
        language: request.language,
        templateId: request.templateId,
        ...(request.avatarId ? { avatarId: request.avatarId } : {}),
        ...(request.offer ? { offer: request.offer } : {}),
        ...(request.delivery ? { delivery: request.delivery } : {}),
        rng: seededChoiceRng(request.seed),
      },
      { id: request.jobId, purpose: 'daily' },
    );
    const caption = splitPostCaption(planned.plan.caption, planned.language);
    return { jobId: job.id, creditCost: job.creditCost, hook: planned.plan.hook, caption: caption.caption, hashtags: caption.hashtags };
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
      // Daily Drops are always portrait 3:4 (feed-friendly), whatever the template's own default.
      aspectRatio: aspectRatioFor(model, DAILY_ASPECT_RATIO),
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
      lines: ids.map((productId) => {
        const headline = request.headlines?.[productId]?.trim();
        return { productId, count: 1, ...(headline ? { headline } : {}) };
      }),
      avatar,
      ...(request.delivery ? { delivery: request.delivery } : {}),
    });
    return { jobId: job.id, creditCost: job.creditCost };
  }

  /** Daily Drops: a carousel without the Studio's review step (the text model plans, the plan is used as is). */
  async requestDailyCarousel(request: DailyCarouselRequest): Promise<{ jobId: string; creditCost: number }> {
    const model = await this.models.get(request.modelKey).catch(() => {
      throw new ValidationError('Choose an available model');
    });
    if (!this.carouselPlanner) throw new ValidationError('Carousels are not available');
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
        aspectRatio: aspectRatioFor(model, DAILY_ASPECT_RATIO),
        delivery: request.delivery ?? 'direct',
        // Automatic posts: the image model paints the slide copy (no overlay step).
        textMode: 'in-model',
        ...(avatarId ? { avatarId } : {}),
        ...(request.offer ? { offer: request.offer } : {}),
      },
      { id: request.jobId, purpose: 'daily' },
    );
    return { jobId: job.id, creditCost: job.creditCost };
  }

  /** Daily Drops: the text model writes the chat (used as is), then one screenshot is drawn. */
  async requestDailyChat(request: DailyChatRequest): Promise<{ jobId: string; creditCost: number }> {
    const model = await this.models.get(request.modelKey).catch(() => {
      throw new ValidationError('Choose an available model');
    });
    if (!this.chatPlanner) throw new ValidationError('WhatsApp chats are not available');
    const offer = request.offer ? { offer: request.offer } : {};
    const script = await this.chatPlanner.plan(request.userId, { productId: request.productId, language: request.language, ...offer });
    const job = await this.createChat(
      request.userId,
      { productId: request.productId, script, modelKey: model.key, aspectRatio: aspectRatioFor(model, DAILY_CHAT_ASPECT_RATIO), count: 1, ...offer },
      { id: request.jobId, purpose: 'daily', ...(request.delivery ? { delivery: request.delivery } : {}) },
    );
    return { jobId: job.id, creditCost: job.creditCost };
  }

  /**
   * "Test this template": one run with one product from the template's own page. Image templates
   * make `count` images, carousel templates one image per slide. No on-image text. Prompt only, like
   * Daily Drops, so the test shows what a drop will make.
   */
  async createTemplateTest(userId: string, input: CreateTemplateTestInput): Promise<GenerationJobDto> {
    const custom = await this.customTemplate(userId, input.templateId);
    const model = await this.models.get(input.modelKey).catch(() => {
      throw new ValidationError('Choose an available model');
    });
    const settings: GenerationSettings = {
      templateId: custom.config.id,
      modelKey: model.key,
      quality: model.qualityOptions[0]?.key ?? 'standard',
      aspectRatio: aspectRatioFor(model, custom.config.recommendedAspectRatio),
      text: { mode: 'none' },
      ...(input.overrides ? { overrides: input.overrides } : {}),
      ...(input.avatarId && custom.config.acceptsAvatar ? { avatarId: input.avatarId } : {}),
      ...(input.selfConsent ? { selfConsent: input.selfConsent } : {}),
    };
    const avatar = await this.loadAvatar(userId, settings);
    return this.createCustomJob(userId, custom, model, settings, avatar, { productId: input.productId, count: input.count, purpose: 'content', delivery: 'direct', promptOnly: true });
  }

  /**
   * Daily Drops with the user's own template: Ellie puts no text on the image (the template's prompt
   * carries its own words), and only a fictional avatar is used.
   */
  async requestDailyCustom(request: DailyCustomRequest): Promise<{ jobId: string; creditCost: number }> {
    const custom = await this.customTemplate(request.userId, request.templateId);
    const model = await this.models.get(request.modelKey).catch(() => {
      throw new ValidationError('Choose an available model');
    });
    const settings: GenerationSettings = {
      templateId: custom.config.id,
      modelKey: model.key,
      quality: model.qualityOptions[0]?.key ?? 'standard',
      aspectRatio: aspectRatioFor(model, custom.config.recommendedAspectRatio),
      text: { mode: 'none' },
      ...(request.avatarId && custom.config.acceptsAvatar ? { avatarId: request.avatarId } : {}),
    };
    const avatar = await this.loadDailyAvatar(request.userId, settings);
    const job = await this.createCustomJob(request.userId, custom, model, settings, avatar, {
      id: request.jobId,
      productId: request.productId,
      count: 1,
      purpose: 'daily',
      delivery: request.delivery ?? 'direct',
      promptOnly: true,
    });
    return { jobId: job.id, creditCost: job.creditCost };
  }

  /** An image job (`count` images) or a carousel job (one item per slide) of the user's own template. */
  private createCustomJob(
    userId: string,
    custom: CustomTemplateForGeneration,
    model: ModelSpec,
    settings: GenerationSettings,
    avatar: AvatarForGeneration | null,
    job: { id?: string; productId: string; count: number; purpose: GenerationPurpose; delivery: Delivery; promptOnly?: boolean },
  ): Promise<GenerationJobDto> {
    const carousel = custom.rules.format === 'carousel';
    return this.createJob(userId, {
      ...(job.id ? { id: job.id } : {}),
      type: carousel ? 'carousel' : 'single',
      purpose: job.purpose,
      subjectId: null,
      settings,
      lines: [{ productId: job.productId, count: carousel ? custom.prompt.slides.length : job.count }],
      avatar,
      delivery: job.delivery,
      custom,
      // Daily Drops and test runs (user decision 2026-12-19): the prompt alone, so a test shows what a drop makes.
      ...(job.promptOnly ? { promptOnly: true } : {}),
      // Without a saved avatar the person is invented on slide 1; later slides use it as the face reference.
      ...(carousel
        ? { customSlides: { chained: custom.config.acceptsAvatar && !avatar && supportsReferenceRole(model, 'AVATAR_IDENTITY_REFERENCE') && model.maxReferenceImages > 1 } }
        : {}),
    });
  }

  private async customTemplate(userId: string, templateId: string): Promise<CustomTemplateForGeneration> {
    if (!customTemplateRowId(templateId)) throw new ValidationError('Choose one of your own templates');
    const custom = await this.customTemplates?.getForGeneration(userId, templateId);
    if (!custom) throw new ValidationError('This template no longer exists. Choose another one.');
    return custom;
  }

  /** Nobody confirms "this avatar is me" for an automatic run, so Daily Drops only use fictional avatars. */
  private async loadDailyAvatar(userId: string, settings: GenerationSettings): Promise<AvatarForGeneration | null> {
    if (!settings.avatarId) return null;
    const avatar = await this.avatars?.getForGeneration(userId, settings.avatarId);
    if (avatar?.kind === 'self') throw new ValidationError('Daily Drops can’t use your own avatar: choose a fictional one');
    return this.loadAvatar(userId, settings);
  }

  /**
   * A `custom-<uuid>` template id: the user's own template. Images: Studio single/bulk, test runs
   * and Daily Drops; carousels only as a carousel job of their own (`customSlides`).
   */
  private async loadCustomTemplate(userId: string, job: JobSpec): Promise<CustomTemplateForGeneration | null> {
    if (!customTemplateRowId(job.settings.templateId)) return null;
    if ((job.purpose !== 'content' && job.purpose !== 'daily') || job.carousel || job.chat || job.post) throw new ValidationError('Choose a template');
    const custom = job.custom ?? (await this.customTemplate(userId, job.settings.templateId));
    if ((custom.rules.format === 'carousel') !== Boolean(job.customSlides)) {
      throw new ValidationError(custom.rules.format === 'carousel' ? 'Test this carousel template on its own page' : 'This template makes one image');
    }
    return custom;
  }

  /**
   * One path for every job. Validates everything up front (template, model, products, avatar,
   * prompts), then in ONE transaction: reserves credits, creates the job + items and writes
   * outbox messages (staggered for large batches). All of it happens, or none of it.
   */
  private async createJob(userId: string, job: JobSpec): Promise<GenerationJobDto> {
    const { settings, lines } = job;
    // The user's own template (Studio images only): its config comes from their saved template.
    const custom = await this.loadCustomTemplate(userId, job);
    const template = custom?.config ?? findTemplate(settings.templateId);
    if (!template) throw new ValidationError('Choose a template');
    if (custom) assertFitsCustomTemplate(custom, settings, lines);
    if (job.purpose !== 'avatar' && !template.listed && !job.carousel && !job.chat && !job.post) throw new ValidationError('Choose a template');
    const model = await this.models.get(settings.modelKey).catch(() => {
      throw new ValidationError('Choose an available model');
    });
    assertModelSupports(model, { aspectRatio: settings.aspectRatio, quality: settings.quality });
    if (job.avatar?.kind === 'self' && !supportsReferenceRole(model, 'AVATAR_IDENTITY_REFERENCE')) {
      throw new ValidationError(`${model.displayName} can’t keep your face. Choose a model that supports your own avatar.`);
    }
    const delivery: Delivery = job.delivery ?? 'direct';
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
        this.planItem({ product, avatar: job.avatar, settings: withLineHeadline(settings, line), template, model, presets, custom, customSlides: job.customSlides, promptOnly: Boolean(custom && job.promptOnly), carousel: job.carousel, chat: job.chat, post: job.post, jobId }, {
          index: index++,
          // Seed per product: adding another product to a batch doesn't change this product's shots.
          variation: { index: variation, seed: `${jobId}:${product?.id ?? 'none'}` },
        }),
      );
    });
    // Batch requests only take a moment to submit; the provider spreads the work itself.
    const offsets = delivery === 'batch' ? items.map(() => 0) : staggerOffsetsMs(items.length, model.rateLimitRpm, model.maxConcurrency);
    const now = Date.now();
    // What each image will probably cost at the provider: its reference photos weigh in.
    const estimate = (referenceCount: number) =>
      this.costs.estimateImage({ modelKey: model.key, delivery, aspectRatio: settings.aspectRatio, quality: settings.quality, referenceCount });
    const paid = items.filter((item) => !item.spec.rendered);
    const counts = [...new Set(paid.map((item) => item.references.length))];
    const estimates = new Map(await Promise.all(counts.map(async (n) => [n, (await estimate(n)).usd] as const)));
    if ([...estimates.values()].some((usd) => usd === null)) {
      throw new ValidationError(`${model.displayName} has no cost price yet, so it can’t be used. Choose another model.`);
    }
    const credits = new Map(await Promise.all([...estimates].map(async ([n, usd]) => [n, (await this.pricer.creditsFor(usd))!] as const)));
    // Slides Ellie draws herself (post chat screens) cost nothing.
    const costUsdOf = (item: { spec: PromptSpec; references: unknown[] }) => (item.spec.rendered ? 0 : estimates.get(item.references.length)!);
    const costOf = (item: { spec: PromptSpec; references: unknown[] }) => (item.spec.rendered ? 0 : credits.get(item.references.length)!);
    const creditCost = roundCredits(items.reduce((sum, item) => sum + costOf(item), 0));

    await this.db.$transaction(async (tx) => {
      await this.ledger.reserve(
        tx,
        userId,
        items.map((item) => ({ referenceId: item.id, amount: costOf(item), providerCostUsd: costUsdOf(item), modelKey: model.key })),
      );
      await tx.generationJob.create({
        data: {
          id: jobId,
          userId,
          type: job.type,
          delivery,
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
          settings: {
            ...settings,
            lines,
            delivery,
            ...(job.carousel ? { carousel: job.carousel } : {}),
            ...(job.chat ? { chat: job.chat } : {}),
            ...(job.post ? { post: { choice: job.post.planned.choice, language: job.post.planned.language, offer: job.post.planned.offer } } : {}),
            ...(job.customSlides ? { customSlides: job.customSlides } : {}),
          } as object,
          itemCount: items.length,
          creditTenths: Math.round(creditCost * 10),
        },
      });
      if (job.post) {
        const { planned } = job.post;
        const caption = splitPostCaption(planned.plan.caption, planned.language);
        await tx.post.create({
          data: {
            id: newId(),
            userId,
            productId: lines[0]!.productId!,
            jobId,
            batchId: job.post.batchId ?? null,
            purpose: job.purpose === 'daily' ? 'daily' : 'content',
            templateId: planned.choice.templateId,
            templateVersion: planned.templateVersion,
            slideCount: planned.choice.slideCount,
            productShot: planned.choice.productShot,
            angle: planned.choice.angle ?? null,
            variant: planned.choice.variant,
            language: planned.language,
            hook: planned.plan.hook,
            caption: caption.caption,
            hashtags: caption.hashtags,
            plan: planned.plan as object,
            ...(planned.offer ? { offer: planned.offer as object } : {}),
            plannerVersion: planned.plannerVersion,
          },
        });
      }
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
          creditTenths: Math.round(costOf(item) * 10),
          delivery,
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
      custom?: CustomTemplateForGeneration | null;
      customSlides?: { chained: boolean };
      /** Own template in a Daily Drop: the prompt is the user's alone. */
      promptOnly?: boolean;
      carousel?: { plan: CarouselPlan; chained: boolean; offer?: Offer; textMode: SlideTextMode };
      chat?: { script: ChatScript; offer?: Offer };
      post?: PostJob;
      jobId: string;
    },
    position: { index: number; variation: { index: number; seed: string } },
  ) {
    const { product, avatar, settings, carousel, chat, post, customSlides } = ctx;
    // Post photos follow the season of the day the job is made (Christmas lights in December).
    const season = post ? seasonFor(new Date()) : null;
    const blocked = carousel
      ? startsBlocked(position.index, carousel.chained)
      : customSlides
        ? startsBlocked(position.index, customSlides.chained)
        : post
          ? postSlideWaits(post, position.index, Boolean(avatar))
          : false;
    const avatarSnapshot: AvatarSnapshot | null = avatar
      ? {
          name: avatar.name,
          attributes: avatar.attributes,
          referenceImageId: avatar.portrait?.imageId ?? null,
          kind: avatar.kind,
          notes: avatar.notes,
          identityPhotoIds: avatar.photos.map((p) => p.imageId),
        }
      : blocked && (carousel || customSlides)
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
              look: product.look,
              referenceImageIds: product.images.map((img) => img.id),
            }
          : null,
        avatar: avatarSnapshot,
        aspectRatio: settings.aspectRatio,
        quality: settings.quality,
        text: settings.text,
        overrides: settings.overrides,
        brief: settings.prompt || undefined,
        ...(ctx.custom
          ? {
              custom: {
                positive: ctx.custom.prompt.positive,
                negative: ctx.custom.prompt.negative,
                safeArea: ctx.custom.safeArea,
                // Daily Drops: only the user's own prompt (user decision 2026-12-19).
                ...(ctx.promptOnly ? { promptOnly: true } : {}),
                ...(customSlides
                  ? { slide: { index: position.index, count: ctx.custom.prompt.slides.length, prompt: ctx.custom.prompt.slides[position.index] ?? '' } }
                  : {}),
              },
            }
          : {}),
        ...(carousel ? { slide: { role: roleOfSlide(position.index), plan: carousel.plan, textMode: carousel.textMode, ...(carousel.offer ? { offer: carousel.offer } : {}) } } : {}),
        ...(chat ? { chat } : {}),
        ...(post
          ? {
              post: {
                plan: post.planned.plan,
                choice: post.planned.choice,
                index: position.index,
                language: post.planned.language,
                seed: ctx.jobId,
                ...(season ? { season } : {}),
                ...(post.planned.offer ? { offer: post.planned.offer } : {}),
                ...(blocked ? { slideOneRef: CAROUSEL_SLIDE_ONE_REF } : {}),
              },
            }
          : {}),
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

  /**
   * "Adjust" or "Regenerate" a finished image: a new, FREE item in the same job (so progress
   * events and views just work), at most FREE_REVISIONS_PER_IMAGE per original image. Always a
   * direct call: the user is waiting for it. Free means 0 credits; custom-plan users pay it at
   * cost like any provider call (the 0-credit hold carries the provider cost).
   */
  async revise(userId: string, itemId: string, input: CreateRevisionInput): Promise<GenerationJobDto> {
    const source = await this.db.generationItem.findFirst({
      where: { id: itemId, userId },
      select: {
        id: true,
        jobId: true,
        productId: true,
        status: true,
        mediaAssetId: true,
        revisionRootId: true,
        promptSpec: true,
        references: true,
        job: { select: { purpose: true, modelKey: true, aspectRatio: true, quality: true, avatarId: true } },
      },
    });
    if (!source) throw new NotFoundError('Image', itemId);
    if (source.job.purpose !== 'content') throw new ValidationError('This image can’t be adjusted here');
    if (source.status !== 'succeeded' || !source.mediaAssetId) throw new ValidationError('Wait until the image is ready');

    const model = await this.models.get(source.job.modelKey).catch(() => {
      throw new ValidationError('The model of this image is no longer available');
    });
    assertModelSupports(model, { aspectRatio: source.job.aspectRatio, quality: source.job.quality });
    if (source.job.avatarId) {
      const avatar = this.avatars ? await this.avatars.getForGeneration(userId, source.job.avatarId) : null;
      if (!avatar) throw new ValidationError('The avatar in this image was deleted, so it can’t be adjusted');
      if (avatar.kind === 'self' && input.selfConsent !== true) throw new ValidationError('Confirm that this avatar is you');
    }

    const [asset] = await this.assets.findMany(userId, [source.mediaAssetId]);
    if (!asset) throw new ValidationError('This image was deleted');
    const sourceSpec = source.promptSpec as unknown as PromptSpec;
    const spec = this.prompts.revise(
      sourceSpec,
      input.mode === 'adjust' ? { mode: 'adjust', instruction: input.instruction, sourceImageId: asset.id } : { mode: 'regenerate' },
      model,
    );
    const stored = new Map((source.references as unknown as StoredReference[]).map((ref) => [ref.imageId, ref]));
    stored.set(asset.id, { role: 'EDIT_SOURCE', imageId: asset.id, storageKey: asset.storageKey, contentType: asset.contentType });
    const references: StoredReference[] = spec.references.map((ref) => {
      const image = stored.get(ref.imageId);
      if (!image) throw new ValidationError('A reference photo is missing');
      return { ...image, role: ref.role };
    });

    const rootId = source.revisionRootId ?? source.id;
    const revisionId = newId();
    const { usd: revisionCostUsd } = await this.costs.estimateImage({
      modelKey: model.key,
      delivery: 'direct',
      aspectRatio: source.job.aspectRatio,
      quality: source.job.quality,
      referenceCount: references.length,
    });
    await this.db.$transaction(async (tx) => {
      // One revision at a time per image chain: the lock makes the free-allowance check exact.
      await tx.$queryRaw`SELECT id FROM generation_items WHERE id = ${rootId}::uuid FOR UPDATE`;
      const versions = await tx.generationItem.findMany({ where: { revisionRootId: rootId }, select: { status: true } });
      if (versions.filter((v) => countsAsRevision(v.status as never)).length >= FREE_REVISIONS_PER_IMAGE) {
        throw new ValidationError(`You’ve used the ${FREE_REVISIONS_PER_IMAGE} adjustments for this image`);
      }
      await this.ledger.reserve(tx, userId, [
        { referenceId: revisionId, amount: 0, providerCostUsd: revisionCostUsd, modelKey: model.key },
      ]);
      const last = await tx.generationItem.aggregate({ where: { jobId: source.jobId }, _max: { index: true } });
      await tx.generationItem.create({
        data: {
          id: revisionId,
          jobId: source.jobId,
          userId,
          index: (last._max.index ?? 0) + 1,
          productId: source.productId,
          status: 'queued',
          promptSpec: spec as object,
          references: references as object,
          creditTenths: 0,
          delivery: 'direct',
          revisionOfItemId: source.id,
          revisionRootId: rootId,
          revisionMode: input.mode,
          revisionNote: input.mode === 'adjust' ? input.instruction : null,
        },
      });
      await writeOutbox(tx, [{ topic: GENERATION_TOPIC, dedupeKey: revisionId, payload: { itemId: revisionId } }]);
      await refreshJobStatus(tx, source.jobId);
    });
    return this.get(userId, source.jobId);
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

/** A line's own headline (Daily Drops) on top of the job's text settings; text-free jobs stay text-free. */
function withLineHeadline(settings: GenerationSettings, line: JobLine): GenerationSettings {
  if (!line.headline || settings.text.mode === 'none') return settings;
  return { ...settings, text: { ...settings.text, content: { ...settings.text.content, headline: line.headline } } };
}

/** The template's own aspect ratio when the model has it; otherwise the model's first (Daily Drops pick for the user). */
/** Daily Drop posts are 3:4 (user decision 2026-12-09); Studio and bulk posts fill the phone (9:16). */
function postAspectRatio(purpose: GenerationPurpose | undefined): string {
  return purpose === 'daily' ? DAILY_ASPECT_RATIO : POST_ASPECT_RATIO;
}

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

/**
 * A post slide waits for slide 1 when it edits slide 1's image, or shows slide 1's person and
 * there is no saved avatar to keep them the same.
 */
function postSlideWaits(post: PostJob, index: number, hasAvatar: boolean): boolean {
  if (index === 0) return false;
  const shape = postSlideShapes(post.planned.choice.templateId, post.planned.choice.slideCount)[index];
  if (!shape || shape.layout === 'chat') return false;
  return shape.chain === 'edit' || (shape.chain === 'identity' && !hasAvatar);
}

/** A user's own template says which scene options and products it may be used with; Ellie adds no text to it. */
function assertFitsCustomTemplate(custom: CustomTemplateForGeneration, settings: GenerationSettings, lines: readonly JobLine[]): void {
  const problem = customTemplateProblem(custom.rules, {
    text: settings.text.mode !== 'none' || lines.some((line) => Boolean(line.headline)),
    overrides: settings.overrides ?? {},
    productIds: lines.flatMap((line) => (line.productId ? [line.productId] : [])),
  });
  if (problem) throw new ValidationError(problem);
}
