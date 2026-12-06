import { newId } from '@ellie/core';
import type { DbClient, TxClient } from '@ellie/db';
import {
  isProviderError,
  type BinaryImage,
  type ProviderAdapterRegistry,
  type ProviderId,
} from '@ellie/ai-providers';
import type { CreditLedger } from '@ellie/mod-credits/contracts';
import type { OverlayApplier } from '@ellie/mod-editor/contracts';
import type { MediaAssetWriter } from '@ellie/mod-media/contracts';
import { providerParams, type ModelSource } from '@ellie/mod-models/contracts';
import type { PromptSpec } from '@ellie/mod-prompt-engine/contracts';
import type { Logger } from '@ellie/observability';
import { writeOutbox, type Limiter } from '@ellie/queue';
import type { StoragePort } from '@ellie/storage';
import { GENERATION_TOPIC, type GenerationCompletionListener, type GenerationItemFinished, type ItemStatus } from '../contracts';
import { resolveSlideOne } from '../domain/carousel';
import { decideFailure, isTerminal, type FailureKind } from '../domain/lifecycle';
import type { GenerationEventPublisher } from './events';
import { refreshJobStatus, type JobViews } from './job-views';

export interface StoredReference {
  role: string;
  imageId: string;
  storageKey: string;
  contentType: string;
}

export interface GenerationProcessorDeps {
  db: DbClient;
  ledger: CreditLedger;
  media: MediaAssetWriter;
  models: ModelSource;
  providers: ProviderAdapterRegistry;
  storage: StoragePort;
  events: GenerationEventPublisher;
  views: JobViews;
  logger: Logger;
  /** Applies editable text after "overlay" generations (editor module). */
  overlay?: OverlayApplier;
  /** Shared limits across all workers (Redis in production). */
  limiter: Limiter;
  /** Max items of ONE user generating at the same time, so big batches can't starve others. */
  perUserConcurrency?: number;
  /** Told when an item reaches a final state (e.g. avatars store their portrait). */
  listeners?: GenerationCompletionListener[];
}

/**
 * Processes one generation item. Safe to run more than once for the same item:
 * - an atomic claim (status queued → dispatching) lets only one worker proceed;
 * - output storage keys and the media asset are deterministic per item;
 * - credits are captured/released through a hold that can only settle once.
 */
export class GenerationProcessor {
  constructor(private readonly deps: GenerationProcessorDeps) {}

  async process(itemId: string): Promise<void> {
    const leases = await this.acquireCapacity(itemId);
    if (!leases) return; // deferred or not processable
    try {
      await this.run(itemId);
    } finally {
      await Promise.all(leases.map(([key, id]) => this.deps.limiter.release(key, id)));
    }
  }

  /**
   * Takes a slot per model and per user, and one unit of the model's requests-per-minute budget,
   * all shared across workers. If any is exhausted, the item is re-scheduled via the outbox for
   * when capacity frees up — a deferral is not an attempt and costs the user nothing.
   */
  private async acquireCapacity(itemId: string): Promise<[string, string][] | null> {
    const { db, limiter } = this.deps;
    const item = await db.generationItem.findUnique({
      where: { id: itemId },
      select: { status: true, userId: true, job: { select: { modelKey: true } } },
    });
    if (!item) return null;
    if (item.status !== 'queued') {
      await this.recoverIfAbandoned(itemId);
      return null;
    }
    const model = await this.deps.models.get(item.job.modelKey);
    const ttl = model.timeoutMs + 60_000;
    const leases: [string, string][] = [];
    const take = async (key: string, limit: number) => {
      const lease = await limiter.acquire(key, limit, ttl);
      if (lease) leases.push([key, lease]);
      return Boolean(lease);
    };

    const gotCapacity =
      (await take(`lim:user:${item.userId}`, this.deps.perUserConcurrency ?? 4)) &&
      (await take(`lim:model:${model.key}`, model.maxConcurrency));
    const rpmWaitMs = gotCapacity ? await limiter.hit(`lim:rpm:${model.key}`, model.rateLimitRpm, 60_000) : 0;

    if (gotCapacity && rpmWaitMs === 0) return leases;

    await Promise.all(leases.map(([key, id]) => limiter.release(key, id)));
    const waitMs = rpmWaitMs > 0 ? rpmWaitMs : 2_000;
    await db.$transaction((tx) => defer(tx, itemId, waitMs + Math.floor(Math.random() * 1_000)));
    return null;
  }

  private async run(itemId: string): Promise<void> {
    const { db, logger } = this.deps;
    const claimed = await db.$queryRaw<{ id: string }[]>`
      UPDATE generation_items
      SET status = 'dispatching', attempts = attempts + 1, started_at = COALESCE(started_at, now()), updated_at = now()
      WHERE id = ${itemId}::uuid AND status = 'queued'
      RETURNING id`;
    if (claimed.length === 0) {
      await this.recoverIfAbandoned(itemId);
      return;
    }

    const item = await db.generationItem.findUniqueOrThrow({
      where: { id: itemId },
      select: {
        id: true,
        userId: true,
        jobId: true,
        index: true,
        attempts: true,
        uncertainRetries: true,
        productId: true,
        promptSpec: true,
        references: true,
        job: { select: { type: true, modelKey: true, productId: true, templateId: true, textMode: true, aspectRatio: true, settings: true, purpose: true, subjectId: true } },
      },
    });
    await db.generationJob.updateMany({ where: { id: item.jobId, status: 'queued' }, data: { status: 'running' } });
    await this.notify(item.userId, itemId);

    const model = await this.deps.models.get(item.job.modelKey);
    const spec = item.promptSpec as unknown as PromptSpec;
    const references = item.references as unknown as StoredReference[];
    const attemptId = newId();
    const startedAt = Date.now();
    await db.generationAttempt.create({
      data: {
        id: attemptId,
        itemId,
        attemptNo: item.attempts,
        provider: model.provider,
        modelKey: model.key,
        providerModelId: model.providerModelId,
        outcome: 'started',
      },
    });

    try {
      const referenceImages: BinaryImage[] = await Promise.all(
        references.map(async (ref) => ({ mimeType: ref.contentType, data: await this.deps.storage.getObject(ref.storageKey) })),
      );
      const adapter = this.deps.providers.get(model.provider as ProviderId);
      const result = await adapter.generateImage(
        {
          providerModelId: model.providerModelId,
          prompt: spec.positive,
          negativePrompt: spec.negative,
          referenceImages,
          aspectRatio: spec.params.aspectRatio,
          quality: spec.params.quality,
          params: providerParams(model.params),
        },
        {
          signal: AbortSignal.timeout(model.timeoutMs),
          onDispatched: async (providerRequestId) => {
            await db.generationItem.update({ where: { id: itemId }, data: { status: 'provider_pending', providerRequestId } });
          },
        },
      );
      const image = result.images[0]!;
      await this.setStatus(itemId, 'storing');
      await db.generationAttempt.update({
        where: { id: attemptId },
        data: {
          outcome: 'succeeded',
          providerRequestId: result.providerRequestId,
          durationMs: Date.now() - startedAt,
          inputTokens: result.usage?.inputTokens,
          outputTokens: result.usage?.outputTokens,
          estimatedCostUsd: result.usage?.estimatedCostUsd,
          finishedAt: new Date(),
        },
      });

      const asset = await this.deps.media.saveGeneratedImage({
        userId: item.userId,
        generationItemId: itemId,
        generationJobId: item.jobId,
        productId: item.productId ?? item.job.productId,
        templateId: item.job.templateId,
        modelKey: model.key,
        kind: item.job.purpose === 'avatar' ? 'avatar' : item.job.purpose === 'daily' ? 'daily' : 'content',
        image,
      });

      if (item.job.textMode === 'overlay') await this.applyOverlay(item.userId, asset.id, item.job, spec);

      await db.$transaction(async (tx) => {
        const done = await tx.generationItem.updateMany({
          where: { id: itemId, status: 'storing' },
          data: { status: 'succeeded', mediaAssetId: asset.id, finishedAt: new Date(), errorCode: null, errorMessage: null },
        });
        if (done.count > 0) await this.deps.ledger.capture(tx, itemId);
        // Carousel slide 1 done: release the slides waiting for its person, in this same transaction.
        if (done.count > 0 && item.job.type === 'carousel' && item.index === 0) {
          await releaseBlockedSlides(tx, item.jobId, { storageKey: asset.storageKey, contentType: asset.contentType });
        }
        await refreshJobStatus(tx, item.jobId);
      });
      logger.info({ itemId, model: model.key, durationMs: Date.now() - startedAt }, 'generation item succeeded');
      await this.announce({ userId: item.userId, jobId: item.jobId, itemId, purpose: item.job.purpose as GenerationItemFinished['purpose'], subjectId: item.job.subjectId, status: 'succeeded', assetId: asset.id });
    } catch (error) {
      const kind: FailureKind = isProviderError(error) ? error.kind : 'internal';
      const retryAfterMs = isProviderError(error) ? error.retryAfterMs : undefined;
      const message = error instanceof Error ? error.message : String(error);
      await db.generationAttempt.update({
        where: { id: attemptId },
        data: {
          outcome: kind === 'uncertain' ? 'uncertain' : 'failed',
          errorKind: kind,
          errorMessage: message.slice(0, 1000),
          durationMs: Date.now() - startedAt,
          finishedAt: new Date(),
        },
      });
      await this.handleFailure(item, kind, message, retryAfterMs);
    } finally {
      await this.notify(item.userId, itemId, item.jobId);
    }
  }

  private async handleFailure(
    item: { id: string; jobId: string; userId: string; attempts: number; uncertainRetries: number },
    kind: FailureKind,
    message: string,
    retryAfterMs?: number,
  ): Promise<void> {
    const decision = decideFailure(kind, item.attempts, item.uncertainRetries, retryAfterMs);
    const level = kind === 'uncertain' ? 'warn' : 'info';
    this.deps.logger[level]({ itemId: item.id, kind, attempts: item.attempts, decision: decision.action, message }, 'generation attempt failed');

    await this.deps.db.$transaction(async (tx) => {
      if (decision.action === 'retry') {
        await tx.generationItem.update({
          where: { id: item.id },
          data: { status: 'queued', ...(decision.uncertain ? { uncertainRetries: { increment: 1 } } : {}) },
        });
        await requeue(tx, item.id, item.attempts, decision.delayMs);
      } else {
        await tx.generationItem.update({
          where: { id: item.id },
          data: { status: 'failed', errorCode: decision.code, errorMessage: decision.message, finishedAt: new Date() },
        });
        await this.deps.ledger.release(tx, item.id);
        await this.failBlockedSlides(tx, item.id, item.jobId);
      }
      await refreshJobStatus(tx, item.jobId);
    });
    if (decision.action === 'fail') {
      const job = await this.deps.db.generationJob.findUnique({ where: { id: item.jobId }, select: { purpose: true, subjectId: true } });
      await this.announce({ userId: item.userId, jobId: item.jobId, itemId: item.id, purpose: (job?.purpose ?? 'content') as GenerationItemFinished['purpose'], subjectId: job?.subjectId ?? null, status: 'failed', assetId: null });
    }
  }

  /** Carousel slide 1 failed for good: the slides waiting for it can't be made; return their credits. */
  private async failBlockedSlides(tx: TxClient, itemId: string, jobId: string): Promise<void> {
    const failed = await tx.generationItem.findUnique({ where: { id: itemId }, select: { index: true, job: { select: { type: true } } } });
    if (failed?.job.type !== 'carousel' || failed.index !== 0) return;
    const dependents = await tx.$queryRaw<{ id: string }[]>`
      UPDATE generation_items
      SET status = 'failed', error_code = 'CAROUSEL_SLIDE_1_FAILED',
          error_message = 'Slide 1 couldn’t be made, so this slide wasn’t either. Your credits were returned.',
          finished_at = now(), updated_at = now()
      WHERE job_id = ${jobId}::uuid AND status = 'blocked'
      RETURNING id`;
    await this.deps.ledger.releaseMany(tx, dependents.map((d) => d.id));
  }

  /** Listener failures are logged, never propagated: the item's own state is already final. */
  private async announce(event: GenerationItemFinished): Promise<void> {
    for (const listener of this.deps.listeners ?? []) {
      try {
        await listener.onItemFinished(event);
      } catch (error) {
        this.deps.logger.error({ err: error, itemId: event.itemId }, 'completion listener failed');
      }
    }
  }

  /**
   * A redelivered job (e.g. the previous worker was killed mid-call) finds its item still "in
   * flight". If it has been quiet longer than the model timeout, nobody is working on it anymore:
   * recover it now instead of waiting for the periodic reconciler.
   */
  private async recoverIfAbandoned(itemId: string): Promise<void> {
    const item = await this.deps.db.generationItem.findUnique({
      where: { id: itemId },
      select: { id: true, jobId: true, userId: true, status: true, attempts: true, uncertainRetries: true, updatedAt: true, job: { select: { modelKey: true } } },
    });
    if (!item || !['dispatching', 'provider_pending', 'storing'].includes(item.status)) return;
    const model = await this.deps.models.get(item.job.modelKey);
    if (Date.now() - item.updatedAt.getTime() < model.timeoutMs + 60_000) return; // still owned by a live worker
    this.deps.logger.warn({ itemId, status: item.status }, 'recovering abandoned generation item');
    await this.handleFailure(item, item.status === 'dispatching' ? 'unavailable' : 'uncertain', 'Recovered abandoned item');
    await this.notify(item.userId, itemId, item.jobId);
  }

  /**
   * Safety net, run periodically: items stuck in flight (worker crash, deploy) longer than
   * `staleMs` go back to the queue — counted as uncertain if the provider may already have run.
   */
  async reconcileStuckItems(staleMs = 5 * 60_000): Promise<number> {
    const stuck = await this.deps.db.generationItem.findMany({
      where: { status: { in: ['dispatching', 'provider_pending', 'storing'] }, updatedAt: { lt: new Date(Date.now() - staleMs) } },
      select: { id: true, jobId: true, userId: true, status: true, attempts: true, uncertainRetries: true },
      take: 100,
    });
    for (const item of stuck) {
      // 'storing' = provider succeeded but we lost the result: retrying re-generates (uncertain cost).
      await this.handleFailure(item, item.status === 'dispatching' ? 'unavailable' : 'uncertain', 'Recovered stuck item');
    }
    return stuck.length;
  }

  /** The image is already safe; a failing overlay must not fail (or re-bill) the item. */
  private async applyOverlay(
    userId: string,
    assetId: string,
    job: { aspectRatio: string; settings: unknown },
    spec: Pick<PromptSpec, 'brandPalette' | 'overlayText'>,
  ): Promise<void> {
    if (!this.deps.overlay) return;
    // The spec carries the resolved texts (incl. price/deal); older jobs only have the settings.
    const content = spec.overlayText ?? (job.settings as { text?: { content?: Record<string, string> } }).text?.content ?? {};
    const palette = spec.brandPalette;
    try {
      await this.deps.overlay.applyTextOverlay({ userId, assetId, aspectRatio: job.aspectRatio, content, ...(palette ? { palette } : {}) });
    } catch (error) {
      this.deps.logger.warn({ err: error, assetId }, 'text overlay failed; original image kept');
    }
  }

  private async setStatus(itemId: string, status: ItemStatus): Promise<void> {
    await this.deps.db.generationItem.update({ where: { id: itemId }, data: { status } });
  }

  private async notify(userId: string, itemId: string, jobId?: string): Promise<void> {
    try {
      const view = await this.deps.views.item(userId, itemId);
      if (!view) return;
      const job = jobId ?? (await this.deps.db.generationItem.findUnique({ where: { id: itemId }, select: { jobId: true } }))?.jobId;
      if (!job) return;
      await this.deps.events.publish(userId, { type: 'item', jobId: job, item: view });
      if (isTerminal(view.status)) {
        const status = await this.deps.db.generationJob.findUnique({ where: { id: job }, select: { status: true } });
        if (status) await this.deps.events.publish(userId, { type: 'job', jobId: job, status: status.status as never });
      }
    } catch (error) {
      this.deps.logger.debug({ err: error, itemId }, 'progress notification failed');
    }
  }
}

/** Queues the blocked slides of a carousel with slide 1's image as their face reference. */
async function releaseBlockedSlides(tx: TxClient, jobId: string, slideOne: { storageKey: string; contentType: string }): Promise<void> {
  const blocked = await tx.generationItem.findMany({ where: { jobId, status: 'blocked' }, select: { id: true, references: true } });
  for (const slide of blocked) {
    const references = resolveSlideOne(slide.references as unknown as StoredReference[], slideOne);
    await tx.generationItem.updateMany({ where: { id: slide.id, status: 'blocked' }, data: { status: 'queued', references: references as object } });
  }
  await writeOutbox(tx, blocked.map((slide) => ({ topic: GENERATION_TOPIC, dedupeKey: slide.id, payload: { itemId: slide.id } })));
}

/** Re-schedules a queued item for later (capacity full). Unique key per deferral. */
async function defer(tx: TxClient, itemId: string, delayMs: number): Promise<void> {
  await writeOutbox(tx, [
    {
      topic: GENERATION_TOPIC,
      dedupeKey: `${itemId}-d${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`,
      payload: { itemId },
      availableAt: new Date(Date.now() + delayMs),
    },
  ]);
}

/** Schedules another attempt through the outbox (durable, delayed, deduplicated per attempt). */
export async function requeue(tx: TxClient, itemId: string, attempt: number, delayMs: number): Promise<void> {
  await writeOutbox(tx, [
    {
      topic: GENERATION_TOPIC,
      dedupeKey: `${itemId}-a${attempt + 1}`,
      payload: { itemId },
      availableAt: new Date(Date.now() + delayMs),
    },
  ]);
}
