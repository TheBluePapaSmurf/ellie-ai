import { AppError, NotFoundError, ValidationError, newId } from '@ellie/core';
import type { DbClient } from '@ellie/db';
import type { CreditLedger, CreditPricer } from '@ellie/mod-credits/contracts';
import type { AiCostEstimator } from '@ellie/mod-ai-usage/contracts';
import type { ModelSource } from '@ellie/mod-models/contracts';
import { MAX_PAID_POST_SLIDES } from '@ellie/mod-prompt-engine/contracts';
import { attributeWorkTo, type Logger } from '@ellie/observability';
import { writeOutbox } from '@ellie/queue';
import { POST_BATCH_TOPIC, type CreatePostBatchInput, type PostBatchDto } from '../contracts';
import type { JobCreator } from './job-creator';

export interface PostBatchJob {
  batchId: string;
}

type BatchErrors = { productId: string; message: string }[];

/**
 * Bulk posts. Creating a batch only stores it and writes an outbox message (planning takes
 * 10–40 s per post, too long for a request); the worker plans and creates the posts one after
 * the other, so every post sees the hooks of the posts before it. A failed post is recorded and
 * never stops the rest.
 */
export class PostBatches {
  constructor(
    private readonly db: DbClient,
    private readonly ledger: CreditLedger,
    private readonly models: ModelSource,
    private readonly costs: AiCostEstimator,
    private readonly pricer: CreditPricer,
  ) {}

  async create(userId: string, input: CreatePostBatchInput): Promise<PostBatchDto> {
    const model = await this.models.get(input.modelKey).catch(() => {
      throw new ValidationError('Choose an available model');
    });
    const total = input.products.reduce((sum, line) => sum + line.posts, 0);
    // Up front with the most a post can cost (3 paid slides); the real holds happen per post.
    const delivery = input.delivery;
    const { usd: cost } = await this.costs.estimateImage({ modelKey: model.key, delivery, aspectRatio: '9:16', quality: model.qualityOptions[0]?.key ?? 'standard' });
    const amount = await this.pricer.creditsFor(cost);
    if (amount === null) throw new ValidationError(`${model.displayName} has no cost price yet, so it can’t be used. Choose another model.`);
    const holds = Array.from({ length: total * MAX_PAID_POST_SLIDES }, (_, i) => ({
      referenceId: `post-batch-check-${i}`,
      amount,
      providerCostUsd: cost,
      modelKey: model.key,
    }));
    if (!(await this.ledger.canCover(userId, holds))) throw new AppError('PAYMENT_REQUIRED', 'Not enough credits for this batch');

    const id = newId();
    await this.db.$transaction(async (tx) => {
      await tx.postBatch.create({ data: { id, userId, status: 'queued', settings: input as object, total } });
      await writeOutbox(tx, [{ topic: POST_BATCH_TOPIC, dedupeKey: id, payload: { batchId: id } satisfies PostBatchJob }]);
    });
    return (await this.get(userId, id))!;
  }

  async get(userId: string, id: string): Promise<PostBatchDto | null> {
    const batch = await this.db.postBatch.findFirst({ where: { id, userId } });
    if (!batch) return null;
    const posts = await this.db.post.findMany({ where: { batchId: id }, orderBy: { createdAt: 'asc' }, select: { jobId: true } });
    return {
      id: batch.id,
      status: batch.status as PostBatchDto['status'],
      total: batch.total,
      created: batch.created,
      failed: batch.failed,
      errors: batch.errors as BatchErrors,
      jobIds: posts.map((p) => p.jobId),
      createdAt: batch.createdAt.toISOString(),
    };
  }
}

/** Worker side of a post batch. Idempotent: a redelivered job continues after the posts already made. */
export class PostBatchRunner {
  constructor(
    private readonly db: DbClient,
    private readonly creator: JobCreator,
    private readonly logger: Logger,
  ) {}

  async run(batchId: string): Promise<void> {
    const batch = await this.db.postBatch.findUnique({ where: { id: batchId } });
    if (!batch) throw new NotFoundError('Post batch', batchId);
    attributeWorkTo(batch.userId);
    if (batch.status === 'completed' || batch.status === 'failed') return;
    await this.db.postBatch.update({ where: { id: batchId }, data: { status: 'running' } });
    const input = batch.settings as unknown as CreatePostBatchInput;
    const made = await this.db.post.groupBy({ by: ['productId'], where: { batchId }, _count: { _all: true } });
    const done = new Map(made.map((m) => [m.productId, m._count._all]));
    const errors: BatchErrors = [];
    let created = made.reduce((sum, m) => sum + m._count._all, 0);
    let stop: string | null = null;

    for (const line of input.products) {
      for (let n = done.get(line.productId) ?? 0; n < line.posts; n++) {
        if (stop) {
          errors.push({ productId: line.productId, message: stop });
          continue;
        }
        try {
          await this.creator.planAndCreatePost(
            batch.userId,
            {
              productId: line.productId,
              modelKey: input.modelKey,
              language: input.language,
              ...(input.templateIds?.length ? { allowed: input.templateIds } : {}),
              ...(input.avatarId ? { avatarId: input.avatarId } : {}),
              ...(input.selfConsent ? { selfConsent: input.selfConsent } : {}),
              ...(input.direction ? { direction: input.direction } : {}),
              delivery: input.delivery,
            },
            { batchId },
          );
          created++;
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          this.logger.warn({ err: error, batchId, productId: line.productId }, 'post in batch failed');
          errors.push({ productId: line.productId, message });
          // Out of credits: the rest can't be paid either.
          if (error instanceof AppError && error.code === 'PAYMENT_REQUIRED') stop = message;
        }
        await this.db.postBatch.update({ where: { id: batchId }, data: { created, failed: errors.length, errors: errors as object } });
      }
    }
    await this.db.postBatch.update({
      where: { id: batchId },
      data: { status: created === 0 && errors.length > 0 ? 'failed' : 'completed', created, failed: errors.length, errors: errors as object, finishedAt: new Date() },
    });
  }
}
