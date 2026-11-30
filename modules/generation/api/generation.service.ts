import { Inject, Injectable } from '@nestjs/common';
import { NotFoundError, RateLimitedError, ValidationError, newId } from '@ellie/core';
import type { DbClient } from '@ellie/db';
import { CREDIT_LEDGER, type CreditLedger } from '@ellie/mod-credits/contracts';
import { MODEL_SOURCE, assertModelSupports, creditCostFor, type ModelSource } from '@ellie/mod-models/contracts';
import { PROMPT_BUILDER, type PromptBuilder, type PromptSpec } from '@ellie/mod-prompt-engine/contracts';
import { PRESET_SOURCE, type PresetSource } from '@ellie/mod-prompt-library/contracts';
import { PRODUCT_READER, type ProductReader } from '@ellie/mod-products/contracts';
import { findTemplate } from '@ellie/mod-templates/contracts';
import { DB } from '@ellie/nest-kit';
import { writeOutbox } from '@ellie/queue';
import {
  GENERATION_TOPIC,
  type CreateGenerationInput,
  type GenerationJobDto,
} from '../contracts';
import { refreshJobStatus } from '../server/job-views';
import type { StoredReference } from '../server/generation-processor';
import type { JobViews } from '../server/job-views';
import { JOB_VIEWS } from './tokens';

/** Max items a user may have waiting or running at once (fair use across users). */
const MAX_ACTIVE_ITEMS_PER_USER = 24;

@Injectable()
export class GenerationService {
  constructor(
    @Inject(DB) private readonly db: DbClient,
    @Inject(CREDIT_LEDGER) private readonly ledger: CreditLedger,
    @Inject(MODEL_SOURCE) private readonly models: ModelSource,
    @Inject(PRODUCT_READER) private readonly products: ProductReader,
    @Inject(PRESET_SOURCE) private readonly presets: PresetSource,
    @Inject(PROMPT_BUILDER) private readonly prompts: PromptBuilder,
    @Inject(JOB_VIEWS) private readonly views: JobViews,
  ) {}

  /**
   * Validates everything up front (template, model, product, prompt), then in ONE transaction:
   * reserves credits, creates the job + items and writes outbox messages. Either all of it
   * happens or none of it — no charged-but-never-queued jobs.
   */
  async create(userId: string, input: CreateGenerationInput): Promise<GenerationJobDto> {
    const template = findTemplate(input.templateId);
    if (!template) throw new ValidationError('Choose a template');
    const model = await this.models.get(input.modelKey).catch(() => {
      throw new ValidationError('Choose an available model');
    });
    assertModelSupports(model, { aspectRatio: input.aspectRatio, quality: input.quality });
    const costPerImage = creditCostFor(model, input.quality);

    const [product, presets, active] = await Promise.all([
      this.products.getForGeneration(userId, input.productId),
      this.presets.all(),
      this.db.generationItem.count({ where: { userId, status: { in: ['queued', 'dispatching', 'provider_pending', 'storing'] } } }),
    ]);
    if (!product) throw new NotFoundError('Product', input.productId);
    if (product.images.length === 0) throw new ValidationError('Add at least one photo to this product first');
    if (active + input.count > MAX_ACTIVE_ITEMS_PER_USER) throw new RateLimitedError(30);

    const jobId = newId();
    const imagesById = new Map(product.images.map((img) => [img.id, img]));
    const items = Array.from({ length: input.count }, (_, index) => {
      const spec: PromptSpec = this.prompts.build(
        {
          template,
          model,
          product: {
            name: product.name,
            brand: product.brand,
            description: product.description,
            referenceImageIds: product.images.map((img) => img.id),
          },
          avatar: null,
          aspectRatio: input.aspectRatio,
          quality: input.quality,
          text: input.text,
          overrides: input.overrides,
          variation: { index, seed: jobId },
        },
        presets,
      );
      const references: StoredReference[] = spec.references.map((ref) => {
        const image = imagesById.get(ref.imageId);
        if (!image) throw new ValidationError('A reference photo is missing');
        return { role: ref.role, imageId: ref.imageId, storageKey: image.storageKey, contentType: image.contentType };
      });
      return { id: newId(), index, spec, references };
    });

    await this.db.$transaction(async (tx) => {
      await this.ledger.reserve(tx, userId, items.map((item) => ({ referenceId: item.id, amount: costPerImage })));
      await tx.generationJob.create({
        data: {
          id: jobId,
          userId,
          type: 'single',
          status: 'queued',
          templateId: template.id,
          templateVersion: template.version,
          modelKey: model.key,
          productId: product.id,
          aspectRatio: input.aspectRatio,
          quality: input.quality,
          textMode: input.text.mode,
          settings: input as object,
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
          status: 'queued',
          promptSpec: item.spec as object,
          references: item.references as object,
          creditCost: costPerImage,
        })),
      });
      await writeOutbox(
        tx,
        items.map((item) => ({ topic: GENERATION_TOPIC, dedupeKey: item.id, payload: { itemId: item.id } })),
      );
    });

    return (await this.views.job(userId, jobId))!;
  }

  async get(userId: string, jobId: string): Promise<GenerationJobDto> {
    const job = await this.views.job(userId, jobId);
    if (!job) throw new NotFoundError('Generation', jobId);
    return job;
  }

  recent(userId: string): Promise<GenerationJobDto[]> {
    return this.views.recentJobs(userId, 10);
  }

  /** Cancels items that haven't started; their credits are released. Running items finish. */
  async cancel(userId: string, jobId: string): Promise<GenerationJobDto> {
    await this.db.$transaction(async (tx) => {
      const job = await tx.generationJob.findFirst({ where: { id: jobId, userId }, select: { id: true } });
      if (!job) throw new NotFoundError('Generation', jobId);
      const queued = await tx.$queryRaw<{ id: string }[]>`
        UPDATE generation_items SET status = 'cancelled', finished_at = now(), updated_at = now()
        WHERE job_id = ${jobId}::uuid AND status = 'queued'
        RETURNING id`;
      for (const item of queued) await this.ledger.release(tx, item.id);
      await refreshJobStatus(tx, jobId);
    });
    return this.get(userId, jobId);
  }
}

