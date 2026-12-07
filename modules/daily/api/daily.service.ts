import { Inject, Injectable } from '@nestjs/common';
import { ConflictError, NotFoundError, ValidationError, newId } from '@ellie/core';
import type { DbClient } from '@ellie/db';
import { CREDIT_LEDGER, type CreditLedger } from '@ellie/mod-credits/contracts';
import { GENERATION_JOBS, type GenerationJobDto, type GenerationJobs } from '@ellie/mod-generation/contracts';
import { MODEL_SOURCE, type ModelSource } from '@ellie/mod-models/contracts';
import { PRODUCT_CATALOG, type ProductCatalog } from '@ellie/mod-products/contracts';
import { OFFER_ERRORS, Offer, formatOffer } from '@ellie/mod-prompt-engine/contracts';
import { DB } from '@ellie/nest-kit';
import {
  DAILY_TEMPLATES,
  type DailyEntryDto,
  type DailyEntryStatus,
  type DailyPinDto,
  type DailyPinInput,
  type DailyPreviewDto,
  type DailyRunStatus,
  type DailyScheduleDto,
  type DailyScheduleInput,
  type DailyTodayDto,
} from '../contracts';
import { localNow } from '../domain/selection';
import { DailyRunner, queueRun } from '../server';
import { DAILY_RUNNER } from './tokens';

const DEFAULT_TIMEZONE = 'Europe/Amsterdam';
const MAX_PINS = 50;

/** Daily Drops for the signed-in user: settings, "add to the next drop", today's feed and "Run now". */
@Injectable()
export class DailyService {
  constructor(
    @Inject(DB) private readonly db: DbClient,
    @Inject(PRODUCT_CATALOG) private readonly catalog: ProductCatalog,
    @Inject(GENERATION_JOBS) private readonly generations: GenerationJobs,
    @Inject(MODEL_SOURCE) private readonly models: ModelSource,
    @Inject(CREDIT_LEDGER) private readonly ledger: CreditLedger,
    @Inject(DAILY_RUNNER) private readonly runner: DailyRunner,
  ) {}

  async schedule(userId: string): Promise<DailyScheduleDto> {
    const row = await this.db.dailySchedule.findUnique({ where: { userId } });
    if (row) {
      return {
        saved: true,
        enabled: row.enabled,
        productCount: row.productCount,
        runHour: row.runHour,
        timezone: row.timezone,
        modelKey: row.modelKey,
        language: row.language as DailyScheduleDto['language'],
        avatarId: row.avatarId,
        templates: row.templates.filter((t): t is DailyScheduleDto['templates'][number] => (DAILY_TEMPLATES as readonly string[]).includes(t)),
      };
    }
    const [model] = await this.models.list({ capability: 'image' });
    return {
      saved: false,
      enabled: false,
      productCount: 10,
      runHour: 7,
      timezone: DEFAULT_TIMEZONE,
      modelKey: model?.key ?? '',
      language: 'nl',
      avatarId: null,
      templates: [...DAILY_TEMPLATES],
    };
  }

  async saveSchedule(userId: string, input: DailyScheduleInput): Promise<DailyScheduleDto> {
    const model = await this.models.get(input.modelKey).catch(() => null);
    if (!model?.enabled || !model.capabilities.includes('image')) throw new ValidationError('Choose an available model');
    const data = { ...input, templates: [...input.templates] };
    await this.db.dailySchedule.upsert({ where: { userId }, create: { userId, ...data }, update: data });
    return this.schedule(userId);
  }

  async pins(userId: string): Promise<DailyPinDto[]> {
    const rows = await this.db.dailyPin.findMany({ where: { userId }, orderBy: { createdAt: 'asc' }, select: { id: true, productId: true, offer: true } });
    return rows.map((row) => ({ id: row.id, productId: row.productId, offer: Offer.nullable().catch(null).parse(row.offer ?? null) }));
  }

  /** Adds (or updates the deal of) a product for the next drop. A deal must fit the product's price. */
  async pin(userId: string, input: DailyPinInput): Promise<DailyPinDto[]> {
    const product = (await this.catalog.listForDaily(userId)).find((p) => p.id === input.productId);
    if (!product) throw new NotFoundError('Product', input.productId);
    if (input.offer) {
      const result = formatOffer(input.offer, product.priceCents, 'nl');
      if (!result.ok) throw new ValidationError(OFFER_ERRORS[result.reason]);
    }
    const count = await this.db.dailyPin.count({ where: { userId } });
    if (count >= MAX_PINS) throw new ValidationError(`At most ${MAX_PINS} extra products per drop`);
    const offer = (input.offer ?? undefined) as object | undefined;
    await this.db.dailyPin.upsert({
      where: { userId_productId: { userId, productId: input.productId } },
      create: { id: newId(), userId, productId: input.productId, offer },
      update: { offer: offer ?? undefined },
    });
    return this.pins(userId);
  }

  async unpin(userId: string, pinId: string): Promise<DailyPinDto[]> {
    await this.db.dailyPin.deleteMany({ where: { id: pinId, userId } });
    return this.pins(userId);
  }

  /** What today's drop would cost (first step of "Run now"). */
  async preview(userId: string): Promise<DailyPreviewDto> {
    const schedule = await this.schedule(userId);
    const today = localNow(new Date(), schedule.timezone).date;
    const [draft, balance, existing] = await Promise.all([
      this.runner.draft(userId, today, schedule),
      this.ledger.balance(userId),
      this.db.dailyRun.findUnique({ where: { userId_runDate: { userId, runDate: today } }, select: { id: true } }),
    ]);
    return {
      products: draft.productIds.length,
      images: draft.images,
      credits: draft.credits ?? 0,
      available: balance.available,
      affordable: draft.credits !== null && (await this.ledger.canCover(userId, draft.holds)),
      funding: balance.funding,
      canRunToday: !existing,
    };
  }

  /** Second step of "Run now": makes today's drop now instead of at the scheduled hour. */
  async runNow(userId: string): Promise<DailyPreviewDto> {
    const row = await this.db.dailySchedule.findUnique({ where: { userId }, select: { timezone: true, lastRunDate: true } });
    if (!row) throw new ValidationError('Save your Daily Drop settings first');
    const today = localNow(new Date(), row.timezone).date;
    const taken = row.lastRunDate !== null && row.lastRunDate >= today;
    if (taken || !(await queueRun(this.db, userId, today, row.lastRunDate, true))) {
      throw new ConflictError('Today’s drop has already been made. The next one comes tomorrow.');
    }
    return this.preview(userId);
  }

  /** The current drop with its posts. One query per kind of data, never per post. */
  async today(userId: string): Promise<DailyTodayDto> {
    const run = await this.db.dailyRun.findFirst({
      where: { userId, status: { not: 'expired' }, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        runDate: true,
        status: true,
        skipReason: true,
        creditCost: true,
        createdAt: true,
        expiresAt: true,
        entries: {
          orderBy: { position: 'asc' },
          select: { id: true, productId: true, templateId: true, jobId: true, status: true, error: true, caption: true, hashtags: true },
        },
      },
    });
    if (!run) return { run: null };
    const jobIds = [...new Set(run.entries.flatMap((e) => (e.jobId && e.status === 'queued' ? [e.jobId] : [])))];
    const [jobs, catalog] = await Promise.all([this.generations.jobs(userId, jobIds), this.catalog.listForDaily(userId)]);
    const jobById = new Map(jobs.map((j) => [j.id, j]));
    const names = new Map(catalog.map((p) => [p.id, p.name]));
    return {
      run: {
        id: run.id,
        runDate: run.runDate,
        status: run.status as DailyRunStatus,
        skipReason: run.skipReason,
        creditCost: run.creditCost,
        createdAt: run.createdAt.toISOString(),
        expiresAt: run.expiresAt.toISOString(),
        entries: run.entries.map((entry): DailyEntryDto => {
          const job = entry.jobId ? jobById.get(entry.jobId) : undefined;
          return {
            id: entry.id,
            productId: entry.productId,
            productName: names.get(entry.productId) ?? '—',
            templateId: entry.templateId,
            status: entry.status as DailyEntryStatus,
            jobStatus: job?.status ?? null,
            error: entry.error ?? itemError(job, entry.productId),
            caption: entry.caption,
            hashtags: entry.hashtags,
            images: imagesOf(job, entry.productId),
          };
        }),
      },
    };
  }
}

/** A batch job has one item per product; a carousel job's items are its slides. */
function itemsOf(job: GenerationJobDto | undefined, productId: string) {
  if (!job) return [];
  return job.type === 'carousel' ? job.items : job.items.filter((item) => item.productId === productId);
}

function imagesOf(job: GenerationJobDto | undefined, productId: string): DailyEntryDto['images'] {
  return itemsOf(job, productId).flatMap((item) =>
    item.image
      ? [{ assetId: item.image.assetId, thumbUrl: item.image.thumbUrl, previewUrl: item.image.previewUrl, width: item.image.width, height: item.image.height }]
      : [],
  );
}

function itemError(job: GenerationJobDto | undefined, productId: string): string | null {
  return itemsOf(job, productId).find((item) => item.error)?.error?.message ?? null;
}
