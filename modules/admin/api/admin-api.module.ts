import { Body, Controller, Get, Inject, Module, Param, Put, Query } from '@nestjs/common';
import { ValidationError } from '@ellie/core';
import { AI_COST_STATS, type AiCostStats } from '@ellie/mod-ai-usage/contracts';
import { CLOUD_BILL_STATS, CLOUD_COST_STATS, CLOUD_USAGE_STATS, GIB, resourceSeconds, type CloudBillStats, type CloudCostStats, type CloudUsageStats } from '@ellie/mod-cloud-usage/contracts';
import { USER_DIRECTORY, USER_STATS, type UserDirectory, type UserStats } from '@ellie/mod-auth/contracts';
import { BILLING_STATS, type BillingStats } from '@ellie/mod-billing/contracts';
import { CREDIT_STATS, type CreditStats } from '@ellie/mod-credits/contracts';
import { CUSTOM_PLAN_DIRECTORY, type CustomPlanDirectory } from '@ellie/mod-custom-plans/contracts';
import { GENERATION_STATS, type GenerationStats } from '@ellie/mod-generation/contracts';
import { MODEL_SOURCE, type ModelSource } from '@ellie/mod-models/contracts';
import { PRESET_ADMIN, PresetCategory, SavePresetInput, type AdminPresetDto, type PresetAdmin } from '@ellie/mod-prompt-library/contracts';
import { TEMPLATES } from '@ellie/mod-templates/contracts';
import { RequireRole, ZodPipe } from '@ellie/nest-kit';
import { AdminUsersQuery, CloudCheckQuery, OVERCHARGE_SINCE, OverviewQuery, type AdminOverviewDto, type AdminUsersPageDto, type CloudCheckDto, type CloudUsageReportDto, type CloudUserGroup, type MarginReportDto, type OverchargeReportDto } from '../contracts';
import { buildCloudCheck } from '../domain/cloud-check';
import { buildMarginRows, marginOf } from '../domain/margin';
import { tallyOvercharge } from '../domain/overcharge';
import { fillDays, periodStart, presetsUsedByTemplates, toModelOverview } from '../domain/overview';

/** Admin console API. Reads other modules only through their stats/admin ports. */
@RequireRole('admin')
@Controller('admin')
class AdminController {
  private readonly protectedPresets = presetsUsedByTemplates(TEMPLATES);

  constructor(
    @Inject(GENERATION_STATS) private readonly generation: GenerationStats,
    @Inject(AI_COST_STATS) private readonly aiCosts: AiCostStats,
    @Inject(CREDIT_STATS) private readonly credits: CreditStats,
    @Inject(BILLING_STATS) private readonly billing: BillingStats,
    @Inject(USER_STATS) private readonly users: UserStats,
    @Inject(MODEL_SOURCE) private readonly models: ModelSource,
    @Inject(PRESET_ADMIN) private readonly presets: PresetAdmin,
    @Inject(USER_DIRECTORY) private readonly directory: UserDirectory,
    @Inject(CUSTOM_PLAN_DIRECTORY) private readonly customPlans: CustomPlanDirectory,
    @Inject(CLOUD_USAGE_STATS) private readonly cloudUsage: CloudUsageStats,
    @Inject(CLOUD_COST_STATS) private readonly cloudCosts: CloudCostStats,
    @Inject(CLOUD_BILL_STATS) private readonly cloudBill: CloudBillStats,
  ) {}

  /** Registered users with their plan (custom plan terms, credit subscription). Writes go to the owner modules. */
  @Get('users')
  async listUsers(@Query(new ZodPipe(AdminUsersQuery)) query: AdminUsersQuery): Promise<AdminUsersPageDto> {
    const page = await this.directory.search({ text: query.q, cursor: query.cursor, limit: 30 });
    const ids = page.items.map((u) => u.id);
    const [plans, subscriptions] = await Promise.all([this.customPlans.forUsers(ids), this.billing.subscriptionsOf(ids)]);
    const planBy = new Map(plans.map((p) => [p.userId, p]));
    const subBy = new Map(subscriptions.map((s) => [s.userId, s]));
    return {
      items: page.items.map((u) => {
        const sub = subBy.get(u.id);
        return { ...u, customPlan: planBy.get(u.id) ?? null, subscription: sub ? { planKey: sub.planKey, status: sub.status } : null };
      }),
      nextCursor: page.nextCursor,
    };
  }

  /** Custom-plan customers: charged since OVERCHARGE_SINCE versus their real token cost (+ 5% on charges from before real cloud costs). Read-only. */
  @Get('users/overcharge')
  async overcharge(): Promise<OverchargeReportDto> {
    const charges = await this.customPlans.capturedSince(new Date(`${OVERCHARGE_SINCE}T00:00:00Z`));
    const [tokens, models] = await Promise.all([
      this.generation.itemTokens(charges.map((c) => c.itemId)),
      this.models.list({ includeDisabled: true }),
    ]);
    const tallies = tallyOvercharge(charges, tokens, new Map(models.map((m) => [m.key, m])));
    const users = new Map((await this.directory.findMany(tallies.map((t) => t.userId))).map((u) => [u.id, u]));
    const eur = (micros: number) => Math.round(micros / 10_000) / 100;
    return {
      since: OVERCHARGE_SINCE,
      rows: tallies.map((t) => ({
        userId: t.userId,
        name: users.get(t.userId)?.name ?? null,
        email: users.get(t.userId)?.email ?? null,
        images: t.images,
        chargedEur: eur(t.chargedMicros),
        fairEur: eur(t.fairMicros),
        differenceEur: eur(t.chargedMicros - t.fairMicros),
        estimatedImages: t.estimatedImages,
      })),
    };
  }

  /** Per customer per UTC day: real AI + cloud cost against what their use brought in. Read-only. */
  @Get('margin')
  async margin(@Query(new ZodPipe(OverviewQuery)) query: OverviewQuery): Promise<MarginReportDto> {
    const since = periodStart(query.days, new Date());
    const [costs, cloud, credits, charges] = await Promise.all([
      this.aiCosts.costByUserDay(since),
      this.cloudCosts.costByUserDay(since),
      this.credits.spentByUserDay(since),
      this.customPlans.chargedByUserDay(since),
    ]);
    const ids = [...new Set([...costs, ...cloud.filter((c) => c.costMicroEur > 0), ...credits, ...charges].map((r) => r.userId))];
    const [eurPerCredit, plans, users] = await Promise.all([this.billing.netEurPerCredit(ids), this.customPlans.forUsers(ids), this.directory.findMany(ids)]);
    const rows = buildMarginRows({ costs, cloud, credits, charges, eurPerCredit, customPlan: new Set(plans.map((p) => p.userId)) });
    const who = new Map(users.map((u) => [u.id, u]));
    const costEur = rows.reduce((sum, r) => sum + r.costEur, 0);
    const paidEur = rows.reduce((sum, r) => sum + r.paidEur, 0);
    return {
      days: query.days,
      rows: rows.map((r) => ({ ...r, name: who.get(r.userId)?.name ?? null, email: who.get(r.userId)?.email ?? null })),
      totals: { costEur: Math.round(costEur * 100) / 100, paidEur: Math.round(paidEur * 100) / 100, margin: marginOf(costEur, paidEur) },
    };
  }

  /** Cloud usage per user per UTC day (storage, signed-URL egress, compute time). Read-only. */
  @Get('cloud-usage')
  async cloudUsageReport(@Query(new ZodPipe(OverviewQuery)) query: OverviewQuery): Promise<CloudUsageReportDto> {
    const rows = await this.cloudUsage.byUserDay(periodStart(query.days, new Date()));
    const who = new Map((await this.directory.findMany([...new Set(rows.map((r) => r.userId))])).map((u) => [u.id, u]));
    const gb = (bytes: number | null) => (bytes === null ? null : Math.round((bytes / GIB) * 10_000) / 10_000);
    const round1 = (v: number) => Math.round(v * 10) / 10;
    return {
      days: query.days,
      egressMeasured: rows.some((r) => r.egressBytes !== null),
      rows: rows.map((r) => {
        const { vcpuSeconds, gibSeconds } = resourceSeconds(r.apiMs, r.workerMs);
        return {
        userId: r.userId,
        name: who.get(r.userId)?.name ?? null,
        email: who.get(r.userId)?.email ?? null,
        day: r.day,
        storageGb: gb(r.storageBytes),
        egressGb: gb(r.egressBytes),
        apiSeconds: round1(r.apiMs / 1000),
        workerSeconds: round1(r.workerMs / 1000),
        vcpuSeconds: round1(vcpuSeconds),
        gibSeconds: round1(gibSeconds),
        };
      }),
    };
  }

  /**
   * One UTC month: Google's bill per service against our cloud costs calculated from usage at the
   * current unit prices, usage per user group and per custom-plan customer. Read-only: nothing is
   * corrected automatically; a big difference only tells the admin to adjust the unit prices.
   */
  @Get('cloud-check')
  async cloudCheck(@Query(new ZodPipe(CloudCheckQuery)) query: CloudCheckQuery): Promise<CloudCheckDto> {
    const [bill, usage, charged] = await Promise.all([
      this.cloudBill.month(query.month),
      this.cloudCosts.monthByUser(query.month),
      this.customPlans.cloudChargedForMonth(query.month),
    ]);
    const ids = [...new Set([...usage.map((u) => u.userId), ...charged.map((c) => c.userId)])];
    const [plans, subscriptions, users] = await Promise.all([this.customPlans.forUsers(ids), this.billing.subscriptionsOf(ids), this.directory.findMany(ids)]);
    const custom = new Set([...plans.map((p) => p.userId), ...charged.map((c) => c.userId)]);
    const subscribed = new Set(subscriptions.filter((s) => s.status === 'active' || s.status === 'trialing' || s.status === 'past_due').map((s) => s.userId));
    const groupOf = (userId: string): CloudUserGroup => (custom.has(userId) ? 'custom' : subscribed.has(userId) ? 'subscription' : 'free');
    return buildCloudCheck({
      month: query.month,
      now: new Date(),
      exportConfigured: this.cloudBill.exportConfigured(),
      bill,
      usage,
      groupOf,
      charged,
      who: new Map(users.map((u) => [u.id, { name: u.name, email: u.email }])),
    });
  }

  @Get('overview')
  async overview(@Query(new ZodPipe(OverviewQuery)) query: OverviewQuery): Promise<AdminOverviewDto> {
    const since = periodStart(query.days, new Date());
    const [usage, daily, durations, errors, credits, subscriptions, mrr, users, models, costs] = await Promise.all([
      this.generation.modelUsage(since),
      this.generation.dailyVolume(since),
      this.generation.durations(since),
      this.generation.errorCodes(since),
      this.credits.totals(since),
      this.billing.subscriptions(),
      this.billing.mrr(),
      this.users.counts(since),
      this.models.list({ includeDisabled: true }),
      this.aiCosts.costByModel(since),
    ]);
    const rows = toModelOverview(usage, new Map(models.map((m) => [m.key, m.displayName])), new Map(costs.map((c) => [c.modelKey, c.costUsd])));
    const succeeded = daily.reduce((s, d) => s + d.succeeded, 0);
    const failed = daily.reduce((s, d) => s + d.failed, 0);
    return {
      days: query.days,
      users,
      images: { succeeded, failed, successRate: succeeded + failed > 0 ? succeeded / (succeeded + failed) : null, ...durations },
      providerCostUsd: Math.round(costs.reduce((sum, c) => sum + c.costUsd, 0) * 100) / 100,
      uncertainAttempts: usage.reduce((s, r) => s + r.uncertain, 0),
      credits,
      subscriptions,
      mrr,
      models: rows,
      daily: fillDays(daily, since, query.days),
      errors,
    };
  }

  @Get('presets')
  async listPresets(): Promise<(AdminPresetDto & { usedBy: string[] })[]> {
    return (await this.presets.list()).map((p) => ({ ...p, usedBy: [...new Set(this.protectedPresets.get(`${p.category}/${p.key}`) ?? [])] }));
  }

  @Put('presets/:category/:key')
  savePreset(
    @Param('category', new ZodPipe(PresetCategory)) category: PresetCategory,
    @Param('key') key: string,
    @Body(new ZodPipe(SavePresetInput)) input: SavePresetInput,
  ): Promise<AdminPresetDto> {
    const usedBy = this.protectedPresets.get(`${category}/${key}`);
    if (!input.enabled && usedBy) {
      throw new ValidationError(`This preset is used by ${[...new Set(usedBy)].join(', ')}. Change the template first.`);
    }
    return this.presets.saveVersion(category, key, input);
  }
}

@Module({ controllers: [AdminController] })
export class AdminApiModule {}
