import { AppError, newId } from '@ellie/core';
import type { DbClient } from '@ellie/db';
import { roundCredits, type CreditHold, type CreditLedger, type CreditPricer } from '@ellie/mod-credits/contracts';
import { DAILY_ASPECT_RATIO, MAX_DAILY_BATCH_PRODUCTS, type GenerationJobDto, type GenerationJobs, type GenerationRequester } from '@ellie/mod-generation/contracts';
import type { AiCostEstimator } from '@ellie/mod-ai-usage/contracts';
import type { Delivery, ModelSource } from '@ellie/mod-models/contracts';
import type { CatalogProduct, ProductCatalog, ProductLooks, ProductNames } from '@ellie/mod-products/contracts';
import {
  CART_CTA,
  CarouselLanguage,
  MAX_POST_SLIDES,
  Offer,
  formatOffer,
  paidPostSlides,
  type PostCopyInput,
  type PostTemplateId,
  type TextSettings,
} from '@ellie/mod-prompt-engine/contracts';
import { CUSTOM_TEMPLATE_LIMITS, addDays, fillCaption, type CustomTemplateSource, type CustomTemplateSummary } from '@ellie/mod-templates/contracts';
import type { Logger } from '@ellie/observability';
import { DAILY_LIFETIME_MS, DAILY_TEMPLATES, MAX_DAILY_PRODUCTS } from '../contracts';
import { WHATSAPP_CHAT_TEMPLATE, isOwnTemplate, isPostTemplate, planJobs } from '../domain/jobs';
import { POST_DAY_OFFSET, assignOwnTemplates, assignTemplates, imagesFor, productsForTemplates, seasonalTemplates, seededRng, selectProducts } from '../domain/selection';
import type { DailyCopy } from './daily-copy';

export interface DailyRunnerDeps {
  db: DbClient;
  catalog: ProductCatalog;
  requester: GenerationRequester;
  jobs: GenerationJobs;
  ledger: CreditLedger;
  models: ModelSource;
  /** Up-front cost of an image (recent average + headroom), for the drop's cover check. */
  costs: AiCostEstimator;
  /** Converts the estimate into credits (the admin's credit value). */
  pricer: CreditPricer;
  copy: DailyCopy;
  /** Short spoken names for the picked products, before copy and images (long shop titles read badly). */
  names?: ProductNames;
  /** Product looks (one photo + text instead of up to 4 photos per image), before the jobs start. */
  looks?: ProductLooks;
  /** The user's own templates (drops with templateSource = custom). */
  templates?: CustomTemplateSource;
  logger: Logger;
  now?: () => Date;
}

/** What a drop needs from the schedule (the API's preview passes the DTO, the worker the row). */
interface DraftSchedule {
  productCount: number;
  modelKey: string;
  templates: string[];
  templateSource?: string;
  customTemplates?: string[];
  delivery?: string;
}

type EntryRow = { id: string; productId: string; templateId: string; jobId: string | null; status: string; offer: unknown; caption: string | null; headline: string | null };

/**
 * Makes one Daily Drop. Idempotent per (user, local date): the run row is unique, the plan
 * (entries with pre-assigned job ids) is written once, and a retried run only requests the jobs
 * that don't exist yet. Generation itself goes through the regular pipeline (credits, outbox).
 */
export class DailyRunner {
  constructor(private readonly deps: DailyRunnerDeps) {}

  /**
   * `manual` = "Run now". An automatic run (tick or extension) that finds the Daily Drop switched
   * off before it was planned makes nothing and frees the day again (lastRunDate), so switching it
   * back on that day can still start one. A run already planned goes on (its credits are held).
   */
  async run(userId: string, runDate: string, options: { manual?: boolean } = {}): Promise<void> {
    const { db, logger } = this.deps;
    const schedule = await db.dailySchedule.findUnique({ where: { userId } });
    if (!schedule) return;
    const language = CarouselLanguage.catch('nl').parse(schedule.language);

    let run = await db.dailyRun.findUnique({ where: { userId_runDate: { userId, runDate } }, select: { id: true, status: true } });
    if (!run && !schedule.enabled && !options.manual) {
      await db.dailySchedule.updateMany({ where: { userId, lastRunDate: runDate }, data: { lastRunDate: null } });
      logger.info({ userId, runDate }, 'daily drop not made: switched off');
      return;
    }
    if (!run) run = await this.plan(userId, runDate, schedule);
    if (run.status !== 'planning') return;

    // Names, then copy: both are painted into the image, so they must exist before the job starts.
    if (this.deps.names || this.deps.looks) {
      const picked = await db.dailyEntry.findMany({ where: { runId: run.id }, select: { productId: true } });
      const productIds = [...new Set(picked.map((e) => e.productId))];
      await this.deps.names?.ensure(userId, productIds);
      await this.deps.looks?.ensure(userId, productIds);
    }
    await this.writeCopy(userId, language, run.id);
    const entries: EntryRow[] = await db.dailyEntry.findMany({
      where: { runId: run.id },
      orderBy: { position: 'asc' },
      select: { id: true, productId: true, templateId: true, jobId: true, status: true, offer: true, caption: true, headline: true },
    });
    await this.startJobs(userId, runDate, schedule, language, entries);

    const started = await db.dailyEntry.findMany({ where: { runId: run.id, status: 'queued' }, select: { jobId: true } });
    const creditCost = roundCredits((await this.deps.jobs.jobs(userId, [...new Set(started.map((e) => e.jobId!))])).reduce((sum, job) => sum + job.creditCost, 0));
    await db.dailyRun.update({ where: { id: run.id }, data: { status: 'generating', creditTenths: Math.round(creditCost * 10) } });
    logger.info({ userId, runDate, entries: entries.length, creditCost }, 'daily drop started');
  }

  /**
   * Today's pick, without writing anything: products (pins and favourites first), a template
   * each, grouped into generation jobs, and what it costs. Same seed ⇒ same draft.
   */
  async draft(userId: string, runDate: string, schedule: DraftSchedule) {
    const { db } = this.deps;
    const rng = seededRng(`${userId}:${runDate}`);
    // The user's own templates bring their products; Ellie's post templates rotate over the whole catalogue.
    const own = schedule.templateSource === 'custom' ? await this.ownTemplates(userId, schedule.customTemplates ?? []) : null;
    // Only post templates that are switched on (Admin → Presets); none of the user's left = all active ones.
    const active = own ? [] : await this.deps.requester.activePostTemplates();
    const chosen = schedule.templates.filter((t) => (DAILY_TEMPLATES as readonly string[]).includes(t) && (active as string[]).includes(t));
    const templates = chosen.length ? chosen : active;
    // Event templates only take part in the days before their event (judged by the day the posts go online).
    const season = seasonalTemplates(
      (own ?? []).map((t) => ({ templateId: t.templateId, productIds: t.rules.productIds, events: t.rules.events, eventLeadDays: t.rules.eventLeadDays })),
      addDays(runDate, POST_DAY_OFFSET),
    );
    const ownRules = season.active;

    const [catalog, pins, history] = await Promise.all([
      this.deps.catalog.listForDaily(userId),
      db.dailyPin.findMany({ where: { userId }, orderBy: { createdAt: 'asc' }, select: { id: true, productId: true, offer: true } }),
      // Last drop per product (distinct on product, newest first): rotation + "not the same template again".
      db.dailyEntry.findMany({
        where: { userId },
        distinct: ['productId'],
        orderBy: [{ productId: 'asc' }, { createdAt: 'desc' }],
        select: { productId: true, templateId: true, createdAt: true },
      }),
    ]);
    const products = new Map<string, CatalogProduct>(catalog.map((p) => [p.id, p]));
    const picked = selectProducts({
      catalog: own ? productsForTemplates(catalog, ownRules) : catalog,
      pinnedIds: pins.map((p) => p.productId),
      lastDropAt: new Map(history.map((h) => [h.productId, h.createdAt])),
      count: Math.min(schedule.productCount, MAX_DAILY_PRODUCTS),
      rng,
    });
    const previous = new Map(history.map((h) => [h.productId, h.templateId]));
    const assignments = own
      ? assignOwnTemplates({ productIds: picked, templates: ownRules, previous, rng })
      : assignTemplates({ productIds: templates.length ? picked : [], templates: templates.length ? templates : ['verhaal'], previous, rng });
    const productIds = own ? picked.filter((id) => assignments.has(id)) : templates.length ? picked : [];
    const slidesOf = new Map((own ?? []).map((t) => [t.templateId, t.rules.slides]));
    // Back in drop order (pins and favourites first).
    const ordered = new Map(productIds.map((id) => [id, assignments.get(id)!]));
    const offers = new Map<string, Offer>();
    for (const pin of pins) {
      const offer = Offer.safeParse(pin.offer);
      if (offer.success && products.has(pin.productId)) offers.set(pin.productId, offer.data);
    }
    const jobs = planJobs({
      assignments: ordered,
      offers,
      priced: new Set(catalog.filter((p) => p.priceCents).map((p) => p.id)),
      maxPerJob: MAX_DAILY_BATCH_PRODUCTS,
    });
    // A post's slide count is chosen when it's written: count the worst case (3 slides; a chat slide is free).
    const images = jobs.reduce(
      (sum, job) =>
        sum +
        job.productIds.length *
          (isPostTemplate(job.templateId)
            ? paidPostSlides(job.templateId as PostTemplateId, MAX_POST_SLIDES)
            : (slidesOf.get(job.templateId) ?? imagesFor(job.templateId))),
      0,
    );
    const model = await this.deps.models.get(schedule.modelKey).catch(() => null);
    const estimate = model
      ? (await this.deps.costs.estimateImage({ modelKey: model.key, delivery: deliveryOf(schedule), aspectRatio: DAILY_ASPECT_RATIO, quality: model.qualityOptions[0]?.key ?? 'standard' })).usd
      : null;
    // No model or no cost price: the drop can't be priced (skipped like a drop without credits).
    const perImage = await this.deps.pricer.creditsFor(estimate);
    const credits = perImage === null ? null : roundCredits(perImage * images);
    // What the drop will hold, image by image, at the schedule's delivery prices.
    const holds: CreditHold[] = model && perImage !== null
      ? Array.from({ length: images }, (_, i) => ({ referenceId: `estimate-${i}`, amount: perImage!, providerCostUsd: estimate, modelKey: model.key }))
      : [];
    // Only the pins that made it into this drop are used up; the others wait for the next one.
    const inDrop = new Set(productIds);
    return {
      productIds,
      jobs,
      offers,
      pinIds: pins.filter((p) => inDrop.has(p.productId)).map((p) => p.id),
      images,
      credits,
      holds,
      /** Own templates chosen, but none of them exists any more. */
      noTemplates: own !== null && own.length === 0,
      /** Own templates chosen, but every one of them waits for its event. */
      outOfSeason: own !== null && own.length > 0 && ownRules.length === 0,
    };
  }

  /** Records the plan, or a skipped run when there's nothing to make or it can't be paid. */
  private async plan(
    userId: string,
    runDate: string,
    schedule: DraftSchedule,
  ): Promise<{ id: string; status: string }> {
    const { db } = this.deps;
    const now = this.deps.now?.() ?? new Date();
    const { productIds, jobs, offers, pinIds, credits, holds, noTemplates, outOfSeason } = await this.draft(userId, runDate, schedule);
    const skipReason =
      productIds.length === 0
        ? noTemplates
          ? 'no_templates'
          : outOfSeason
            ? 'out_of_season'
            : 'no_products'
        : credits === null
          ? 'model_unavailable'
          : !(await this.deps.ledger.canCover(userId, holds))
            ? 'insufficient_credits'
            : null;
    const runId = newId();
    try {
      await db.$transaction(async (tx) => {
        await tx.dailyRun.create({
          data: {
            id: runId,
            userId,
            runDate,
            status: skipReason ? 'skipped' : 'planning',
            skipReason,
            expiresAt: new Date(now.getTime() + DAILY_LIFETIME_MS),
          },
        });
        await tx.dailySchedule.update({ where: { userId }, data: { lastRunDate: runDate } });
        if (skipReason) return;
        let position = 0;
        await tx.dailyEntry.createMany({
          data: jobs.flatMap((job) => {
            const jobId = newId();
            return job.productIds.map((productId) => ({
              id: newId(),
              runId,
              userId,
              productId,
              templateId: job.templateId,
              jobId,
              status: 'pending',
              hashtags: [],
              offer: (offers.get(productId) ?? job.offer ?? undefined) as object | undefined,
              position: position++,
            }));
          }),
        });
        // A pin is for one drop.
        await tx.dailyPin.deleteMany({ where: { id: { in: pinIds } } });
      });
    } catch (error) {
      // Another attempt planned this day first: use its plan.
      if ((error as { code?: string }).code === 'P2002') {
        return (await db.dailyRun.findUnique({ where: { userId_runDate: { userId, runDate } }, select: { id: true, status: true } }))!;
      }
      throw error;
    }
    return { id: runId, status: skipReason ? 'skipped' : 'planning' };
  }

  /** Requests every job that isn't there yet; one failing job never stops the others (except credits). */
  private async startJobs(
    userId: string,
    runDate: string,
    schedule: { modelKey: string; avatarId: string | null; delivery: string },
    language: CarouselLanguage,
    entries: EntryRow[],
  ): Promise<void> {
    const { db, logger } = this.deps;
    const groups = new Map<string, EntryRow[]>();
    for (const entry of entries) {
      if (entry.status !== 'pending' || !entry.jobId) continue;
      groups.set(entry.jobId, [...(groups.get(entry.jobId) ?? []), entry]);
    }
    if (groups.size === 0) return;
    const delivery = deliveryOf(schedule);
    // Resumed run: jobs a previous attempt already created.
    const existing = new Map((await this.deps.jobs.jobs(userId, [...groups.keys()])).map((j) => [j.id, j]));
    let outOfCredits = false;

    for (const [jobId, group] of groups) {
      const ids = group.map((e) => e.id);
      const made = existing.get(jobId);
      if (made) {
        await db.dailyEntry.updateMany({ where: { id: { in: ids } }, data: { status: 'queued', ...postCopy(made, group[0]!) } });
        continue;
      }
      if (outOfCredits) {
        await db.dailyEntry.updateMany({ where: { id: { in: ids } }, data: { status: 'skipped', error: 'Not enough credits' } });
        continue;
      }
      const first = group[0]!;
      const offer = Offer.safeParse(first.offer);
      try {
        if (isPostTemplate(first.templateId)) {
          // One after another: each plan sees the hooks of the posts written before it (also in this drop).
          const post = await this.deps.requester.requestDailyPost({
            jobId,
            userId,
            productId: first.productId,
            modelKey: schedule.modelKey,
            language,
            templateId: first.templateId as PostTemplateId,
            delivery,
            seed: `${userId}:${runDate}:${first.productId}`,
            ...(schedule.avatarId ? { avatarId: schedule.avatarId } : {}),
            ...(offer.success ? { offer: offer.data } : {}),
          });
          await db.dailyEntry.update({
            where: { id: first.id },
            data: { status: 'queued', caption: post.caption, hashtags: post.hashtags, headline: post.hook },
          });
          continue;
        } else if (isOwnTemplate(first.templateId)) {
          await this.deps.requester.requestDailyCustom({
            jobId,
            userId,
            productId: first.productId,
            templateId: first.templateId,
            modelKey: schedule.modelKey,
            language,
            delivery,
            ...(schedule.avatarId ? { avatarId: schedule.avatarId } : {}),
            ...(offer.success ? { offer: offer.data } : {}),
            ...(first.headline ? { headline: first.headline } : {}),
          });
        } else if (first.templateId === WHATSAPP_CHAT_TEMPLATE) {
          await this.deps.requester.requestDailyChat({
            jobId,
            userId,
            productId: first.productId,
            modelKey: schedule.modelKey,
            language,
            delivery,
            ...(offer.success ? { offer: offer.data } : {}),
          });
        } else if (first.templateId === 'product-carousel') {
          await this.deps.requester.requestDailyCarousel({
            jobId,
            userId,
            productId: first.productId,
            modelKey: schedule.modelKey,
            language,
            delivery,
            ...(schedule.avatarId ? { avatarId: schedule.avatarId } : {}),
            ...(offer.success ? { offer: offer.data } : {}),
          });
        } else {
          await this.deps.requester.requestDailyBatch({
            jobId,
            userId,
            templateId: first.templateId,
            modelKey: schedule.modelKey,
            delivery,
            ...(schedule.avatarId ? { avatarId: schedule.avatarId } : {}),
            text: inImageText(language, offer.success ? offer.data : null),
            productIds: group.map((e) => e.productId),
            headlines: Object.fromEntries(group.flatMap((e) => (e.headline ? [[e.productId, e.headline]] : []))),
          });
        }
        await db.dailyEntry.updateMany({ where: { id: { in: ids } }, data: { status: 'queued' } });
      } catch (error) {
        if (error instanceof AppError && error.code === 'PAYMENT_REQUIRED') {
          outOfCredits = true;
          await db.dailyEntry.updateMany({ where: { id: { in: ids } }, data: { status: 'skipped', error: 'Not enough credits' } });
          continue;
        }
        // Expected refusals (a product without photos, a deal its price doesn't allow…) fail just this post.
        if (!(error instanceof AppError) || error.code === 'INTERNAL') throw error;
        logger.warn({ userId, jobId, err: error }, 'daily job not started');
        await db.dailyEntry.updateMany({ where: { id: { in: ids } }, data: { status: 'failed', error: error.message.slice(0, 300) } });
      }
    }
  }

  private async writeCopy(userId: string, language: CarouselLanguage, runId: string): Promise<void> {
    const { db } = this.deps;
    // Posts bring their own caption (written with the slides); the copywriter is for the older templates.
    const entries = await db.dailyEntry.findMany({
      where: { runId, status: { in: ['pending', 'queued'] }, caption: null, templateId: { notIn: [...DAILY_TEMPLATES] } },
      orderBy: { position: 'asc' },
      select: { id: true, productId: true, templateId: true, offer: true },
    });
    if (entries.length === 0) return;
    const products = new Map((await this.deps.catalog.listForDaily(userId)).map((p) => [p.id, p]));
    const own = entries.some((e) => isOwnTemplate(e.templateId))
      ? new Map((await this.deps.templates?.summaries(userId) ?? []).map((t) => [t.templateId, t]))
      : new Map<string, CustomTemplateSummary>();
    /** Captions the user wrote themselves (own templates with fixed copy), filled in per product. */
    const fixed = new Map<string, { caption: string; hashtags: string[] }>();
    const posts: PostCopyInput['posts'] = entries.flatMap((entry) => {
      const product = products.get(entry.productId);
      if (!product) return [];
      const template = own.get(entry.templateId);
      if (isOwnTemplate(entry.templateId) && !template) return []; // template deleted since the plan: no copy
      if (template?.copy.mode === 'fixed') {
        fixed.set(entry.id, { caption: fillCaption(template.copy.caption, { name: product.spokenName, brand: product.spokenBrand }), hashtags: template.copy.hashtags });
        // Own templates put their own words on the image: nothing left for the copywriter.
        return [];
      }
      const offer = Offer.safeParse(entry.offer);
      const offerText = offer.success ? formatOffer(offer.data, product.priceCents, language) : null;
      const direction = template?.copy.mode === 'product' ? template.copy.caption : '';
      return [
        {
          ref: entry.id,
          product: { name: product.spokenName, brand: product.spokenBrand, description: product.description },
          templateId: template ? `custom-${template.rules.format}` : entry.templateId,
          offer: offerText?.ok ? offerText.text : null,
          ...(direction ? { direction } : {}),
        },
      ];
    });
    const copy = await this.deps.copy.write(userId, language, posts);
    const updates = entries.flatMap((entry) => {
      const written = copy.get(entry.id);
      const mine = fixed.get(entry.id);
      if (mine) return [{ id: entry.id, caption: mine.caption, hashtags: mine.hashtags, headline: written?.headline ?? null }];
      if (!written) return [];
      return [{ id: entry.id, caption: written.caption, hashtags: written.hashtags, headline: written.headline ?? null }];
    });
    // Product copy of an own template: the seller's own hashtags first, then Ellie's.
    for (const update of updates) {
      const entry = entries.find((e) => e.id === update.id)!;
      const template = own.get(entry.templateId);
      if (template?.copy.mode === 'product' && template.copy.hashtags.length) {
        update.hashtags = [...new Set([...template.copy.hashtags, ...update.hashtags])].slice(0, CUSTOM_TEMPLATE_LIMITS.hashtags);
      }
    }
    // Few rows (≤ 50); each gets its own text, so one update per entry.
    await db.$transaction(
      updates.map((u) => db.dailyEntry.update({ where: { id: u.id }, data: { caption: u.caption, headline: u.headline, hashtags: u.hashtags } })),
    );
  }

  /** The chosen own templates that still exist, in the order the user chose them. */
  private async ownTemplates(userId: string, ids: readonly string[]): Promise<CustomTemplateSummary[]> {
    if (!this.deps.templates || ids.length === 0) return [];
    const all = new Map((await this.deps.templates.summaries(userId)).map((t) => [t.templateId, t]));
    return ids.flatMap((id) => (all.has(id) ? [all.get(id)!] : []));
  }
}

/**
 * Daily Drops are automatic posts: the image model paints all text into the image (no overlay,
 * no text-free images). Always the cart line; the post's own headline comes per product, a deal
 * when the user pinned one.
 */
export function inImageText(language: CarouselLanguage, offer: Offer | null): TextSettings {
  return { mode: 'in-model', content: { cta: CART_CTA[language] }, language, ...(offer ? { offer } : {}) };
}

/** Economy (batch) unless the user chose Fast: a drop is scheduled for the next day, so it can wait. */
function deliveryOf(schedule: { delivery?: string }): Delivery {
  return schedule.delivery === 'direct' ? 'direct' : 'batch';
}

/** A resumed post whose entry missed its copy (the job was made, the entry update wasn't): take it from the job. */
function postCopy(job: GenerationJobDto, entry: EntryRow): { caption?: string; hashtags?: string[]; headline?: string } {
  if (!job.post || entry.caption) return {};
  return { caption: job.post.caption, hashtags: job.post.hashtags, headline: job.post.hook };
}
