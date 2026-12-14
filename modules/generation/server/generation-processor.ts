import { newId } from '@ellie/core';
import type { DbClient, TxClient } from '@ellie/db';
import {
  isProviderError,
  supportsBatch,
  type BatchPoll,
  type BinaryImage,
  type ImageGenerationRequest,
  type ImageGenerationResult,
  type ProviderAdapterRegistry,
  type ProviderId,
} from '@ellie/ai-providers';
import type { CreditLedger } from '@ellie/mod-credits/contracts';
import type { OverlayApplier } from '@ellie/mod-editor/contracts';
import type { MediaAssetWriter } from '@ellie/mod-media/contracts';
import type { AiCallCost, AiCallLog } from '@ellie/mod-ai-usage/contracts';
import { providerParams, type ModelSource, type ModelSpec } from '@ellie/mod-models/contracts';
import type { PromptSpec } from '@ellie/mod-prompt-engine/contracts';
import { attributeWorkTo, type Logger } from '@ellie/observability';
import { writeOutbox, type Limiter } from '@ellie/queue';
import type { StoragePort } from '@ellie/storage';
import { GENERATION_TOPIC, type GenerationCompletionListener, type GenerationItemFinished, type ItemStatus, type PostOverlayApplier, type PostSlideRenderer } from '../contracts';
import { resolveSlideOne } from '../domain/carousel';
import { decideFailure, isTerminal, type FailureKind } from '../domain/lifecycle';
import type { GenerationEventPublisher } from './events';
import type { FocusLocator } from './focus-locator';
import { refreshJobStatus, type JobViews } from './job-views';

/** Batch polling: often at first (fast batches finish in minutes), then every few minutes. */
export const BATCH_FIRST_POLL_MS = 15_000;
/** Providers finish or expire a batch within 24 h; after this we stop waiting and generate directly. */
export const BATCH_MAX_WAIT_MS = 25 * 60 * 60_000;
/**
 * A Daily Drop lives 24 hours and is scheduled for the next day, so its batches can't wait a day:
 * after this the batch is cancelled and the image made directly (two chained slides ≈ 8.5 h at worst).
 */
export const DAILY_BATCH_MAX_WAIT_MS = 4 * 60 * 60_000;
/** After asking the provider to cancel: how long we keep polling for its outcome before going direct. */
export const BATCH_CANCEL_GRACE_MS = 15 * 60_000;

export function batchMaxWaitMs(purpose: string): number {
  return purpose === 'daily' ? DAILY_BATCH_MAX_WAIT_MS : BATCH_MAX_WAIT_MS;
}

export function nextBatchPollMs(elapsedMs: number): number {
  if (elapsedMs < 2 * 60_000) return BATCH_FIRST_POLL_MS;
  if (elapsedMs < 30 * 60_000) return 60_000;
  return 5 * 60_000;
}

const RUN_SELECT = {
  id: true,
  userId: true,
  jobId: true,
  index: true,
  attempts: true,
  uncertainRetries: true,
  productId: true,
  promptSpec: true,
  references: true,
  delivery: true,
  providerRequestId: true,
  batchSubmittedAt: true,
  updatedAt: true,
  status: true,
  revisionRootId: true,
  job: { select: { type: true, modelKey: true, productId: true, templateId: true, textMode: true, aspectRatio: true, settings: true, purpose: true, subjectId: true } },
} as const;

type RunItem = {
  id: string;
  userId: string;
  jobId: string;
  index: number;
  attempts: number;
  uncertainRetries: number;
  productId: string | null;
  promptSpec: unknown;
  references: unknown;
  delivery: string;
  providerRequestId: string | null;
  batchSubmittedAt: Date | null;
  updatedAt: Date;
  status: string;
  revisionRootId: string | null;
  job: { type: string; modelKey: string; productId: string | null; templateId: string; textMode: string; aspectRatio: string; settings: unknown; purpose: string; subjectId: string | null };
};

export interface StoredReference {
  role: string;
  imageId: string;
  storageKey: string;
  contentType: string;
}

export interface GenerationProcessorDeps {
  db: DbClient;
  ledger: CreditLedger;
  /** Records what every provider call cost (tokens × the model's rates). */
  aiCalls: AiCallLog;
  media: MediaAssetWriter;
  models: ModelSource;
  providers: ProviderAdapterRegistry;
  storage: StoragePort;
  events: GenerationEventPublisher;
  views: JobViews;
  logger: Logger;
  /** Applies editable text after "overlay" generations (editor module). */
  overlay?: OverlayApplier;
  /** Measures where a carousel photo's focus is, so the slide copy goes around it. */
  focus?: FocusLocator;
  /** Draws the post slides Ellie makes herself (chat screens; editor module). */
  postRenderer?: PostSlideRenderer;
  /** Sets a post slide's copy on its image (editor module). */
  postOverlay?: PostOverlayApplier;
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
    // A submitted batch request: this message is a poll, not a new attempt (no capacity needed).
    const state = await this.deps.db.generationItem.findUnique({ where: { id: itemId }, select: { status: true, delivery: true, userId: true } });
    if (state) attributeWorkTo(state.userId); // compute time metering (cloud-usage)
    if (state?.status === 'provider_pending' && state.delivery === 'batch') return this.pollBatch(itemId);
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

    const item: RunItem = await db.generationItem.findUniqueOrThrow({ where: { id: itemId }, select: RUN_SELECT });
    await db.generationJob.updateMany({ where: { id: item.jobId, status: 'queued' }, data: { status: 'running' } });
    await this.notify(item.userId, itemId);

    const model = await this.deps.models.get(item.job.modelKey);
    const spec = item.promptSpec as unknown as PromptSpec;
    const references = item.references as unknown as StoredReference[];
    if (spec.rendered) {
      await this.renderPostSlide(item, model, spec);
      return;
    }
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
      const request: ImageGenerationRequest = {
        providerModelId: model.providerModelId,
        prompt: spec.positive,
        negativePrompt: spec.negative,
        referenceImages,
        aspectRatio: spec.params.aspectRatio,
        quality: spec.params.quality,
        params: providerParams(model.params),
      };

      if (item.delivery === 'batch' && supportsBatch(adapter)) {
        // Batch: hand the request to the provider and come back for the result (pollBatch).
        const { batchId } = await adapter.submitBatch(request, { signal: AbortSignal.timeout(60_000) });
        await db.$transaction(async (tx) => {
          await tx.generationItem.updateMany({
            where: { id: itemId, status: 'dispatching' },
            data: { status: 'provider_pending', providerRequestId: batchId, batchSubmittedAt: new Date() },
          });
          await tx.generationAttempt.update({ where: { id: attemptId }, data: { providerRequestId: batchId } });
          await schedulePoll(tx, itemId, BATCH_FIRST_POLL_MS);
        });
        logger.info({ itemId, model: model.key, batchId }, 'generation item submitted as batch');
        return;
      }
      if (item.delivery === 'batch') logger.warn({ itemId, provider: model.provider }, 'provider has no batch API; generating directly');

      const result = await adapter.generateImage(request, {
        signal: AbortSignal.timeout(model.timeoutMs),
        onDispatched: async (providerRequestId) => {
          await db.generationItem.update({ where: { id: itemId }, data: { status: 'provider_pending', providerRequestId } });
        },
      });
      await this.setStatus(itemId, 'storing');
      await this.complete(item, model, spec, attemptId, startedAt, result);
    } catch (error) {
      const kind: FailureKind = isProviderError(error) ? error.kind : 'internal';
      const retryAfterMs = isProviderError(error) ? error.retryAfterMs : undefined;
      const message = error instanceof Error ? error.message : String(error);
      // Only what the provider (may have) billed: a call it ran without a usable image, or an uncertain one.
      if (isProviderError(error) && error.usage) await this.recordCall(item, model, spec, attemptId, 'succeeded', error.usage);
      else if (kind === 'uncertain') await this.recordCall(item, model, spec, attemptId, 'uncertain', undefined);
      await this.finishAttempt(attemptId, kind, message, startedAt);
      await this.handleFailure(item, kind, message, retryAfterMs);
    } finally {
      await this.notify(item.userId, itemId, item.jobId);
    }
  }

  /**
   * The provider produced the image (directly or through a batch): store it, apply overlay text,
   * then mark it succeeded and capture its credits in one transaction. Item status is 'storing'.
   */
  private async complete(item: RunItem, model: ModelSpec, spec: PromptSpec, attemptId: string | null, startedAt: number, result: ImageGenerationResult): Promise<void> {
    const { db, logger } = this.deps;
    const itemId = item.id;
    let image = result.images[0]!;
    // What the provider billed, from the tokens (an estimate when it reported none).
    const cost = await this.recordCall(item, model, spec, attemptId, 'succeeded', result.usage);
    if (attemptId) {
      await db.generationAttempt.update({
        where: { id: attemptId },
        data: {
          outcome: 'succeeded',
          providerRequestId: result.providerRequestId ?? item.providerRequestId,
          durationMs: Date.now() - startedAt,
          inputTokens: result.usage?.inputTokens,
          outputTokens: result.usage?.outputTokens,
          estimatedCostUsd: cost?.costUsd,
          finishedAt: new Date(),
        },
      });
    }

    // A chat slide with a photo attachment: the provider made the photo, Ellie draws the chat around it.
    if (spec.postOverlay?.layout === 'chat' && !spec.rendered) image = await this.chatWithPhoto(spec, image);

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

    if (spec.slideOverlay) await this.applySlideOverlay(item.userId, asset.id, item.job.aspectRatio, spec, image);
    else if (spec.postOverlay && !spec.rendered && spec.postOverlay.layout !== 'chat') await this.applyPostOverlay(item.userId, asset.id, item.job.aspectRatio, spec, image);
    else if (item.job.textMode === 'overlay') await this.applyOverlay(item.userId, asset.id, item.job, spec);

    await db.$transaction(async (tx) => {
      const done = await tx.generationItem.updateMany({
        where: { id: itemId, status: 'storing' },
        data: { status: 'succeeded', mediaAssetId: asset.id, finishedAt: new Date(), errorCode: null, errorMessage: null },
      });
      if (done.count > 0) {
        const captured = await this.deps.ledger.capture(tx, itemId, { providerCostUsd: cost?.costUsd });
        // Credit users pay the real cost (≤ the hold): the item shows what was really spent.
        if (captured.settled) await tx.generationItem.update({ where: { id: itemId }, data: { creditTenths: Math.round(captured.credits * 10) } });
      }
      // Carousel slide 1 done: release the slides waiting for its person, in this same transaction.
      if (done.count > 0 && (item.job.type === 'carousel' || item.job.type === 'post') && item.index === 0 && !item.revisionRootId) {
        await releaseBlockedSlides(tx, item.jobId, { storageKey: asset.storageKey, contentType: asset.contentType });
      }
      await refreshJobStatus(tx, item.jobId);
    });
    logger.info({ itemId, model: model.key, delivery: item.delivery, durationMs: Date.now() - startedAt }, 'generation item succeeded');
    await this.announce({ userId: item.userId, jobId: item.jobId, itemId, purpose: item.job.purpose as GenerationItemFinished['purpose'], subjectId: item.job.subjectId, status: 'succeeded', assetId: asset.id });
  }

  /**
   * One poll of a submitted batch request. Pending → poll again later (through the outbox).
   * Finished → store it like a direct result. Failed or expired → the normal failure policy; a
   * batch that didn't run (expired, unavailable) is retried as a DIRECT call, so the user still
   * gets the image (we pay the difference).
   */
  private async pollBatch(itemId: string): Promise<void> {
    const { db, logger } = this.deps;
    const item: RunItem | null = await db.generationItem.findUnique({ where: { id: itemId }, select: RUN_SELECT });
    if (!item || item.status !== 'provider_pending' || item.delivery !== 'batch' || !item.providerRequestId) return;
    const model = await this.deps.models.get(item.job.modelKey);
    const adapter = this.deps.providers.get(model.provider as ProviderId);
    const submittedAt = (item.batchSubmittedAt ?? item.updatedAt).getTime();
    const elapsed = Date.now() - submittedAt;
    const attempt = await db.generationAttempt.findFirst({ where: { itemId, outcome: 'started' }, orderBy: { attemptNo: 'desc' }, select: { id: true } });

    if (!supportsBatch(adapter)) {
      await this.batchFailed(item, attempt?.id ?? null, 'unavailable', 'The provider can no longer be asked for this batch', submittedAt);
      return;
    }

    let poll: BatchPoll;
    try {
      poll = await adapter.pollBatch(item.providerRequestId, { signal: AbortSignal.timeout(60_000) });
    } catch (error) {
      logger.warn({ err: error, itemId }, 'batch poll failed; polling again later');
      await db.$transaction((tx) => schedulePoll(tx, itemId, nextBatchPollMs(elapsed)));
      return;
    }

    if (poll.state === 'pending') {
      const limit = batchMaxWaitMs(item.job.purpose);
      if (elapsed > limit + BATCH_CANCEL_GRACE_MS) {
        await this.batchFailed(item, attempt?.id ?? null, 'unavailable', 'The batch took too long', submittedAt);
      } else if (elapsed > limit) {
        // Too slow: ask the provider to stop it, then keep polling. The next polls bring either its
        // result (it ran after all: used, nothing made twice) or "cancelled" (→ a direct call).
        await adapter.cancelBatch?.(item.providerRequestId, { signal: AbortSignal.timeout(60_000) }).catch((error: unknown) => {
          logger.warn({ err: error, itemId }, 'batch cancel failed; polling on');
        });
        await db.$transaction((tx) => schedulePoll(tx, itemId, 60_000));
      } else {
        await db.$transaction((tx) => schedulePoll(tx, itemId, nextBatchPollMs(elapsed)));
      }
      return;
    }
    if (poll.state === 'failed') {
      await this.batchFailed(item, attempt?.id ?? null, poll.error.kind, poll.error.message, submittedAt);
      return;
    }

    // Only one poll may store the result.
    const claimed = await db.generationItem.updateMany({ where: { id: itemId, status: 'provider_pending' }, data: { status: 'storing' } });
    if (claimed.count === 0) return;
    try {
      await this.complete(item, model, item.promptSpec as unknown as PromptSpec, attempt?.id ?? null, submittedAt, poll.result);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // The provider ran (and billed) the batch: retrying would generate it again.
      await this.handleFailure(item, 'uncertain', message);
    } finally {
      await this.notify(item.userId, itemId, item.jobId);
    }
  }

  private async batchFailed(item: RunItem, attemptId: string | null, kind: FailureKind, message: string, submittedAt: number): Promise<void> {
    if (attemptId) await this.finishAttempt(attemptId, kind, message, submittedAt);
    if (kind === 'unavailable' || kind === 'rate_limited') {
      await this.deps.db.generationItem.updateMany({ where: { id: item.id, status: 'provider_pending' }, data: { delivery: 'direct' } });
    }
    await this.handleFailure(item, kind, message);
    await this.notify(item.userId, item.id, item.jobId);
  }

  /** Records the attempt's provider cost; never fails the item (a broken log is a warning). */
  private async recordCall(
    item: RunItem,
    model: ModelSpec,
    spec: PromptSpec,
    attemptId: string | null,
    outcome: 'succeeded' | 'uncertain',
    usage: ImageGenerationResult['usage'],
  ): Promise<AiCallCost | null> {
    try {
      return await this.deps.aiCalls.record({
        userId: item.userId,
        kind: 'image',
        modelKey: model.key,
        outcome,
        usage,
        delivery: item.delivery === 'batch' ? 'batch' : 'direct',
        itemId: item.id,
        attemptId: attemptId ?? undefined,
        aspectRatio: spec.params.aspectRatio,
        quality: spec.params.quality,
        referenceCount: (item.references as unknown as StoredReference[]).length,
      });
    } catch (error) {
      this.deps.logger.warn({ err: error, itemId: item.id }, 'could not record the image cost');
      return null;
    }
  }

  private async finishAttempt(attemptId: string, kind: FailureKind, message: string, startedAt: number): Promise<void> {
    await this.deps.db.generationAttempt.update({
      where: { id: attemptId },
      data: {
        outcome: kind === 'uncertain' ? 'uncertain' : 'failed',
        errorKind: kind,
        errorMessage: message.slice(0, 1000),
        durationMs: Date.now() - startedAt,
        finishedAt: new Date(),
      },
    });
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
    if ((failed?.job.type !== 'carousel' && failed?.job.type !== 'post') || failed.index !== 0) return;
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
      select: { id: true, jobId: true, userId: true, status: true, delivery: true, attempts: true, uncertainRetries: true, updatedAt: true, job: { select: { modelKey: true } } },
    });
    if (!item || !['dispatching', 'provider_pending', 'storing'].includes(item.status)) return;
    if (item.status === 'provider_pending' && item.delivery === 'batch') return; // waiting for its batch: polls own it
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
      where: {
        status: { in: ['dispatching', 'provider_pending', 'storing'] },
        updatedAt: { lt: new Date(Date.now() - staleMs) },
        // Batch requests wait for hours on purpose; their polls own them.
        NOT: { status: 'provider_pending', delivery: 'batch' },
      },
      select: { id: true, jobId: true, userId: true, status: true, attempts: true, uncertainRetries: true },
      take: 100,
    });
    // Safety net for batches whose poll chain was lost: past the provider's 24 h, generate directly.
    const overdue = await this.deps.db.generationItem.findMany({
      where: { status: 'provider_pending', delivery: 'batch', batchSubmittedAt: { lt: new Date(Date.now() - BATCH_MAX_WAIT_MS - 60 * 60_000) } },
      select: RUN_SELECT,
      take: 100,
    });
    for (const item of overdue) {
      await this.batchFailed(item, null, 'unavailable', 'Recovered overdue batch', (item.batchSubmittedAt ?? item.updatedAt).getTime());
    }
    for (const item of stuck) {
      // 'storing' = provider succeeded but we lost the result: retrying re-generates (uncertain cost).
      await this.handleFailure(item, item.status === 'dispatching' ? 'unavailable' : 'uncertain', 'Recovered stuck item');
    }
    return stuck.length + overdue.length;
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

  /**
   * A post slide Ellie draws herself (the chat screen): no provider call and no credits (its hold
   * is 0). Stored and finished like any generated image; a rendering error fails the item.
   */
  private async renderPostSlide(item: RunItem, model: ModelSpec, spec: PromptSpec): Promise<void> {
    const startedAt = Date.now();
    try {
      if (!this.deps.postRenderer || !spec.postOverlay) throw new Error('Chat screens can’t be drawn on this worker');
      const { width, height } = chatSize(spec.params.aspectRatio);
      const image = await this.deps.postRenderer.renderChat({ overlay: spec.postOverlay, width, height });
      await this.setStatus(item.id, 'storing');
      await this.complete(item, model, spec, null, startedAt, { images: [image] });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await this.handleFailure(item, 'internal', message);
    } finally {
      await this.notify(item.userId, item.id, item.jobId);
    }
  }

  /** The chat screen with the generated photo as its shared photo; a rendering error fails the item (it is the slide). */
  private async chatWithPhoto(spec: PromptSpec, photo: BinaryImage): Promise<BinaryImage> {
    if (!this.deps.postRenderer || !spec.postOverlay) throw new Error('Chat screens can’t be drawn on this worker');
    const { width, height } = chatSize(spec.params.aspectRatio);
    return this.deps.postRenderer.renderChat({ overlay: spec.postOverlay, width, height, photo: photo.data });
  }

  /** Post slide: the editor sets its copy around the measured focus. Never fails the item. */
  private async applyPostOverlay(userId: string, assetId: string, aspectRatio: string, spec: Pick<PromptSpec, 'brandPalette' | 'postOverlay'>, image: BinaryImage): Promise<void> {
    if (!this.deps.postOverlay || !spec.postOverlay) return;
    try {
      const focus = await this.deps.focus?.locate(image, userId);
      const result = await this.deps.postOverlay.applyPostOverlay({
        userId,
        assetId,
        aspectRatio,
        overlay: spec.postOverlay,
        ...(focus?.length ? { focus } : {}),
        ...(spec.brandPalette ? { palette: spec.brandPalette } : {}),
      });
      // The layout keeps faces and the product free where the photo allows; record where it couldn't.
      if (result?.covered) {
        this.deps.logger.warn({ assetId, layout: spec.postOverlay.layout, coverage: result.coverage, dropped: result.dropped }, 'post text still covers a face or the product');
      } else if (result?.dropped) {
        this.deps.logger.info({ assetId, layout: spec.postOverlay.layout, dropped: result.dropped }, 'post texts left out to keep faces and the product free');
      }
    } catch (error) {
      this.deps.logger.warn({ err: error, assetId }, 'post overlay failed; original image kept');
    }
  }

  /** Carousel slide in overlay mode: the editor lays out the slide's copy. Never fails the item either. */
  private async applySlideOverlay(
    userId: string,
    assetId: string,
    aspectRatio: string,
    spec: Pick<PromptSpec, 'brandPalette' | 'slideOverlay'>,
    image: BinaryImage,
  ): Promise<void> {
    if (!this.deps.overlay || !spec.slideOverlay) return;
    const palette = spec.brandPalette;
    try {
      // Text goes around the measured focus (head, product, inset); unknown = the editor's fixed zones.
      const focus = await this.deps.focus?.locate(image, userId);
      const content = { ...spec.slideOverlay, ...(focus?.length ? { focus } : {}) };
      await this.deps.overlay.applySlideOverlay({ userId, assetId, aspectRatio, content, ...(palette ? { palette } : {}) });
    } catch (error) {
      this.deps.logger.warn({ err: error, assetId }, 'slide overlay failed; original image kept');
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

/** Next look at a submitted batch request. Unique key per poll. */
async function schedulePoll(tx: TxClient, itemId: string, delayMs: number): Promise<void> {
  await writeOutbox(tx, [
    {
      topic: GENERATION_TOPIC,
      dedupeKey: `${itemId}-p${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`,
      payload: { itemId },
      availableAt: new Date(Date.now() + delayMs),
    },
  ]);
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

/** Chat screens are drawn 1080 px wide in the slide's shape. */
function chatSize(aspectRatio: string): { width: number; height: number } {
  const [w, h] = aspectRatio.split(':').map(Number);
  const width = 1080;
  return { width, height: Math.round((width * (h || 16)) / (w || 9)) };
}
