import { Inject, Injectable, Optional } from '@nestjs/common';
import { ConflictError, NotFoundError, ValidationError, newId } from '@ellie/core';
import type { DbClient } from '@ellie/db';
import { CREDIT_LEDGER, type CreditLedger } from '@ellie/mod-credits/contracts';
import { USAGE_PRICER, type UsagePricer } from '@ellie/mod-custom-plans/contracts';
import { GENERATION_JOBS, type GenerationJobDto, type GenerationJobs } from '@ellie/mod-generation/contracts';
import { MEDIA_RETENTION, type MediaRetention } from '@ellie/mod-media/contracts';
import { MODEL_SOURCE, type ModelSource } from '@ellie/mod-models/contracts';
import { PRODUCT_CATALOG, type ProductCatalog } from '@ellie/mod-products/contracts';
import { OFFER_ERRORS, Offer, formatOffer } from '@ellie/mod-prompt-engine/contracts';
import { CUSTOM_TEMPLATE_SOURCE, type CustomTemplateSource } from '@ellie/mod-templates/contracts';
import { DB } from '@ellie/nest-kit';
import {
  DAILY_TEMPLATES,
  type DailyEntryDto,
  type DailyClearDto,
  type DailyExtensionStartDto,
  type DailyEntryStatus,
  type DailyPinDto,
  type DailyPinInput,
  type DailyPreviewDto,
  type DailyRunStatus,
  type DailyScheduleDto,
  type DailyScheduleInput,
  type DailyTodayDto,
} from '../contracts';
import { isOwnTemplate } from '../domain/jobs';
import { imagesFor, localNow } from '../domain/selection';
import { DailyRunner, queueRun } from '../server';
import { DAILY_RUNNER } from './tokens';

const DEFAULT_TIMEZONE = 'Europe/Amsterdam';
const MAX_PINS = 50;
/** A run still being planned (copy written, jobs requested) can't be cleared, unless it got stuck. */
const PLANNING_GRACE_MS = 10 * 60 * 1000;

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
    @Inject(MEDIA_RETENTION) private readonly retention: MediaRetention,
    @Inject(USAGE_PRICER) private readonly pricer: UsagePricer,
    @Optional() @Inject(CUSTOM_TEMPLATE_SOURCE) private readonly templates?: CustomTemplateSource,
  ) {}

  async schedule(userId: string): Promise<DailyScheduleDto> {
    const row = await this.db.dailySchedule.findUnique({ where: { userId } });
    if (row) {
      // Templates deleted since they were chosen drop out of the settings (the runner skips them too).
      const mine = row.customTemplates.length > 0 ? await this.myTemplateIds(userId) : new Set<string>();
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
        templateSource: row.templateSource === 'custom' ? 'custom' : 'standard',
        customTemplates: row.customTemplates.filter((id) => isOwnTemplate(id) && mine.has(id)),
        startBy: row.startBy === 'extension' ? 'extension' : 'hour',
        delivery: row.delivery === 'direct' ? 'direct' : 'batch',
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
      templateSource: 'standard',
      customTemplates: [],
      startBy: 'hour',
      delivery: 'batch',
    };
  }

  private async myTemplateIds(userId: string): Promise<Set<string>> {
    return new Set((await this.templates?.summaries(userId) ?? []).map((t) => t.templateId));
  }

  async saveSchedule(userId: string, input: DailyScheduleInput): Promise<DailyScheduleDto> {
    const model = await this.models.get(input.modelKey).catch(() => null);
    if (!model?.enabled || !model.capabilities.includes('image')) throw new ValidationError('Choose an available model');
    // A chosen template that was deleted meanwhile is simply left out.
    const mine = input.customTemplates.length > 0 ? await this.myTemplateIds(userId) : new Set<string>();
    const customTemplates = input.customTemplates.filter((id) => mine.has(id));
    if (input.templateSource === 'custom' && customTemplates.length === 0) throw new ValidationError('Choose at least one of your templates');
    const data = { ...input, templates: [...input.templates], customTemplates };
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
    // Custom plan: about what the drop will cost in euros (each image's estimate; never billed more).
    const estimatedUsd = draft.holds.reduce((sum, h) => sum + (h.providerCostUsd ?? 0), 0);
    const eur = balance.funding === 'custom' ? await this.pricer.priceEur(userId, estimatedUsd) : null;
    return {
      products: draft.productIds.length,
      images: draft.images,
      credits: draft.credits ?? 0,
      eur,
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

  /**
   * The Chrome extension starts today's drop after it checked the showcase. From then on the
   * worker's hourly start skips this user (startBy = extension). Not bound to the run hour: the
   * extension decides when. Same claim as the tick and "Run now", so a day is never made twice.
   */
  async startFromExtension(userId: string): Promise<DailyExtensionStartDto> {
    const status = await this.extensionStatus(userId);
    if (status.state !== 'due') return status;
    const row = await this.db.dailySchedule.findUniqueOrThrow({ where: { userId }, select: { lastRunDate: true } });
    const started = await queueRun(this.db, userId, status.runDate!, row.lastRunDate, false);
    return { ...status, state: started ? 'started' : 'already' };
  }

  /**
   * Whether the extension may start today's drop now: as soon as the day begins (its first check
   * after midnight, or when Chrome opens), whatever the run hour, which only applies to the
   * hourly start (user decision 2026-12-07). Asking also marks the schedule as extension-started.
   */
  async extensionStatus(userId: string): Promise<DailyExtensionStartDto> {
    const row = await this.db.dailySchedule.findUnique({ where: { userId }, select: { enabled: true, timezone: true, runHour: true, lastRunDate: true, startBy: true } });
    if (!row) return { state: 'not-set-up', runDate: null };
    if (row.startBy !== 'extension') await this.db.dailySchedule.update({ where: { userId }, data: { startBy: 'extension' } });
    if (!row.enabled) return { state: 'disabled', runDate: null, runHour: row.runHour };
    const local = localNow(new Date(), row.timezone);
    if (row.lastRunDate !== null && row.lastRunDate >= local.date) return { state: 'already', runDate: local.date, runHour: row.runHour };
    return { state: 'due', runDate: local.date, runHour: row.runHour };
  }

  /**
   * "Clear the drop" (testing, experimenting): clears EVERY drop that is still live, not only
   * today's: a drop lives 24 h, so yesterday evening's drop is still shown (and handed to the
   * extension) after today's is cleared. Cancels what is still running, deletes the images (hidden
   * at once, files purged) and the runs with their entries, and frees today, so the next start
   * (Run now, the extension, or the hourly tick) makes a fresh drop today. Consumed pins stay
   * consumed; posts already scheduled in TikTok stay there; their open tasks are skipped by the
   * scheduler because the drop is gone.
   */
  async clearToday(userId: string): Promise<DailyClearDto> {
    const schedule = await this.db.dailySchedule.findUnique({ where: { userId }, select: { timezone: true, lastRunDate: true } });
    if (!schedule) throw new ValidationError('Save your Daily Drop settings first');
    const today = localNow(new Date(), schedule.timezone).date;
    const now = new Date();
    const runs = await this.db.dailyRun.findMany({
      where: { userId, OR: [{ runDate: today }, { status: { not: 'expired' }, expiresAt: { gt: now } }] },
      select: { id: true, status: true, createdAt: true, entries: { select: { jobId: true } } },
    });
    if (runs.some((run) => run.status === 'planning' && now.getTime() - run.createdAt.getTime() < PLANNING_GRACE_MS)) {
      throw new ConflictError('A drop is still being planned. Try again in a minute.');
    }
    if (runs.length === 0 && schedule.lastRunDate !== today) return { cleared: false, images: 0 };

    const jobIds = [...new Set(runs.flatMap((run) => run.entries.flatMap((e) => (e.jobId ? [e.jobId] : []))))];
    let images = 0;
    if (jobIds.length > 0) {
      for (const job of await this.generations.jobs(userId, jobIds)) {
        if (job.status === 'queued' || job.status === 'running') await this.generations.cancel(userId, job.id);
      }
      images = (await this.retention.removeForJobs(userId, jobIds)).deleted;
    }
    // Frees today only if nobody claimed it again meanwhile (same claim rule as queueRun).
    await this.db.$transaction([
      this.db.dailyRun.deleteMany({ where: { userId, id: { in: runs.map((run) => run.id) } } }),
      this.db.dailySchedule.updateMany({ where: { userId, lastRunDate: today }, data: { lastRunDate: null } }),
    ]);
    return { cleared: true, images };
  }

  /** The current drop with its posts. One query per kind of data, never per post. */
  today(userId: string): Promise<DailyTodayDto> {
    return this.liveRun(userId);
  }

  /** One drop of the user that hasn't expired yet (e.g. yesterday's, after today's has started). */
  runById(userId: string, runId: string): Promise<DailyTodayDto> {
    return this.liveRun(userId, runId);
  }

  /** The newest unexpired drop, or the given one if it hasn't expired. */
  private async liveRun(userId: string, runId?: string): Promise<DailyTodayDto> {
    const run = await this.db.dailyRun.findFirst({
      where: { userId, ...(runId ? { id: runId } : {}), status: { not: 'expired' }, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        runDate: true,
        status: true,
        skipReason: true,
        creditTenths: true,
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
    const own = run.entries.some((e) => isOwnTemplate(e.templateId));
    const [jobs, catalog, templates] = await Promise.all([
      this.generations.jobs(userId, jobIds),
      this.catalog.listForDaily(userId),
      own && this.templates ? this.templates.summaries(userId) : Promise.resolve([]),
    ]);
    const jobById = new Map(jobs.map((j) => [j.id, j]));
    const templateById = new Map(templates.map((t) => [t.templateId, t]));
    const names = new Map(catalog.map((p) => [p.id, p.name]));
    return {
      run: {
        id: run.id,
        runDate: run.runDate,
        status: run.status as DailyRunStatus,
        skipReason: run.skipReason,
        creditCost: run.creditTenths / 10,
        createdAt: run.createdAt.toISOString(),
        expiresAt: run.expiresAt.toISOString(),
        entries: run.entries.map((entry): DailyEntryDto => {
          const job = entry.jobId ? jobById.get(entry.jobId) : undefined;
          return {
            id: entry.id,
            productId: entry.productId,
            productName: names.get(entry.productId) ?? '—',
            templateId: entry.templateId,
            templateName: templateById.get(entry.templateId)?.name ?? null,
            status: entry.status as DailyEntryStatus,
            jobStatus: job?.status ?? null,
            error: entry.error ?? itemError(job, entry.productId),
            caption: entry.caption,
            hashtags: entry.hashtags,
            images: imagesOf(job, entry.productId),
            expectedImages:
              job?.post?.slideCount ??
              (isOwnTemplate(entry.templateId)
                ? job?.type === 'carousel'
                  ? job.items.length
                  : (templateById.get(entry.templateId)?.rules.slides ?? 1)
                : imagesFor(entry.templateId)),
          };
        }),
      },
    };
  }
}

/** A batch job has one item per product; a carousel's or post's items are its slides. */
function itemsOf(job: GenerationJobDto | undefined, productId: string) {
  if (!job) return [];
  return job.type === 'carousel' || job.type === 'post' ? job.items : job.items.filter((item) => item.productId === productId);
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
