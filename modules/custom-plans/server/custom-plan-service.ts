import { NotFoundError } from '@ellie/core';
import type { DbClient, TxClient } from '@ellie/db';
import type { UserDirectory } from '@ellie/mod-auth/contracts';
import { ESTIMATE_HEADROOM, type AiCostEstimator } from '@ellie/mod-ai-usage/contracts';
import { estimatedImageCostUsd, type Delivery, type ModelSource, type ModelSpec } from '@ellie/mod-models/contracts';
import {
  CLOUD_COST_KINDS,
  microsToEur,
  monthStartUtc,
  usagePriceMicros,
  type AdminCustomPlanDto,
  type CapturedChargeRow,
  type AssignCustomPlanInput,
  type CustomPlanDirectory,
  type CustomPlanMembers,
  type CustomPlanUsageDto,
  type MonthCostsRow,
  type UsageChargeReader,
  type UsageLine,
  type UsagePricer,
  type UsageStatements,
  type UsageTx,
} from '../contracts';
import { eurToCents } from '../domain/cap';
import { monthOf } from '../domain/platform-fee';
import { mergeLines } from '../domain/usage';
import { PlatformFees } from './platform-fees';

export interface CustomPlanServiceDeps {
  db: DbClient;
  models: ModelSource;
  users: UserDirectory;
  fxRate: number;
  /** Up-front cost of an image (recent average + headroom); without it the model's typical call + headroom. */
  costs?: AiCostEstimator;
  now?: () => Date;
}

const round2 = (eur: number): number => Math.round(eur * 100) / 100;
/** Prices per image are shown to 4 decimals (fractions of a cent matter at cost). */
const round4 = (eur: number): number => Math.round(eur * 10_000) / 10_000;

/**
 * Custom plans: the admin write path (assign/remove), the user's usage summary, the admin
 * directory read port and the statements billing invoices from.
 */
export class CustomPlanService implements CustomPlanDirectory, CustomPlanMembers, UsageStatements, UsageChargeReader, UsagePricer {
  constructor(private readonly deps: CustomPlanServiceDeps) {}

  private get fees(): PlatformFees {
    return new PlatformFees({ db: this.deps.db, now: this.deps.now });
  }

  private get db(): DbClient {
    return this.deps.db;
  }

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  // ---- Admin ----

  async assign(adminId: string, userId: string, input: AssignCustomPlanInput): Promise<AdminCustomPlanDto> {
    if (!(await this.deps.users.find(userId))) throw new NotFoundError('User', userId);
    const terms = {
      monthlyCapCents: input.monthlyCapEur === null ? null : eurToCents(input.monthlyCapEur),
    };
    await this.db.customPlan.upsert({
      where: { userId },
      create: { userId, ...terms, assignedBy: adminId },
      update: { ...terms, assignedBy: adminId },
    });
    return (await this.forUsers([userId]))[0]!;
  }

  /**
   * Back to credits. Charges already recorded stay: running items settle as usage and captured
   * usage is still invoiced at the next monthly run.
   */
  async remove(userId: string): Promise<void> {
    await this.db.customPlan.deleteMany({ where: { userId } });
  }

  async withPlan(userIds: readonly string[]): Promise<Set<string>> {
    if (userIds.length === 0) return new Set();
    const rows = await this.db.customPlan.findMany({ where: { userId: { in: [...userIds] } }, select: { userId: true } });
    return new Set(rows.map((r) => r.userId));
  }

  async forUsers(userIds: readonly string[]): Promise<AdminCustomPlanDto[]> {
    if (userIds.length === 0) return [];
    const ids = [...userIds];
    const since = monthStartUtc(this.now());
    const [plans, spent, cloud, platform] = await Promise.all([
      this.db.customPlan.findMany({
        where: { userId: { in: ids } },
        select: { userId: true, monthlyCapCents: true, createdAt: true },
      }),
      this.db.usageCharge.groupBy({
        by: ['userId'],
        where: {
          userId: { in: ids },
          status: { in: ['held', 'captured'] },
          createdAt: { gte: since },
        },
        _sum: { priceMicros: true },
      }),
      this.db.cloudCharge.groupBy({
        by: ['userId'],
        where: { userId: { in: ids }, day: { gte: since } },
        _sum: { priceMicros: true },
      }),
      this.db.platformFee.findMany({
        where: { userId: { in: ids }, month: monthOf(since) },
        select: { userId: true, priceMicros: true },
      }),
    ]);
    const spentBy = new Map(spent.map((s) => [s.userId, s._sum.priceMicros ?? 0]));
    for (const c of cloud) spentBy.set(c.userId, (spentBy.get(c.userId) ?? 0) + (c._sum.priceMicros ?? 0));
    for (const f of platform) spentBy.set(f.userId, (spentBy.get(f.userId) ?? 0) + f.priceMicros);
    const terms = await this.fees.termsFor(plans.map((p) => p.userId));
    return plans.map((p) => ({
      userId: p.userId,
      monthlyCapEur: p.monthlyCapCents === null ? null : p.monthlyCapCents / 100,
      monthSpentEur: round2(microsToEur(spentBy.get(p.userId) ?? 0)),
      assignedAt: p.createdAt.toISOString(),
      platformFee: terms.get(p.userId)!,
    }));
  }

  async capturedSince(since: Date): Promise<CapturedChargeRow[]> {
    const rows = await this.db.usageCharge.findMany({
      where: { status: 'captured', createdAt: { gte: since } },
      select: {
        id: true,
        userId: true,
        modelKey: true,
        priceMicros: true,
        fxRate: true,
        marginBps: true,
        overheadBps: true,
      },
    });
    return rows.map(({ id, ...row }) => ({ itemId: id, ...row }));
  }

  async chargedByUserDay(since: Date): Promise<{ userId: string; day: string; priceMicros: number }[]> {
    const rows = await this.db.$queryRaw<{ user_id: string; day: string; price_micros: bigint | number }[]>`
      SELECT user_id, day, COALESCE(SUM(price_micros), 0)::bigint AS price_micros FROM (
        SELECT user_id, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day, price_micros
        FROM usage_charges WHERE status = 'captured' AND created_at >= ${since}
        UNION ALL
        SELECT user_id, to_char(day, 'YYYY-MM-DD'), price_micros FROM cloud_charges WHERE day >= ${since}::date
      ) charges
      GROUP BY 1, 2 ORDER BY 2, 1`;
    return rows.map((r) => ({ userId: r.user_id, day: r.day, priceMicros: Number(r.price_micros) }));
  }

  async cloudChargedForMonth(month: string): Promise<{ userId: string; cloudMicros: number; platformMicros: number }[]> {
    const rows = await this.db.$queryRaw<{ user_id: string; cloud: bigint; platform: bigint }[]>`
      SELECT user_id, SUM(cloud)::bigint AS cloud, SUM(platform)::bigint AS platform FROM (
        SELECT user_id, price_micros AS cloud, 0 AS platform FROM cloud_charges WHERE to_char(day, 'YYYY-MM') = ${month}
        UNION ALL
        SELECT user_id, 0, price_micros FROM platform_fees WHERE month = ${month}
      ) charges
      GROUP BY user_id ORDER BY user_id`;
    return rows.map((r) => ({ userId: r.user_id, cloudMicros: Number(r.cloud), platformMicros: Number(r.platform) }));
  }

  // ---- The user's own view ----

  async usage(userId: string): Promise<CustomPlanUsageDto> {
    const now = this.now();
    const since = monthStartUtc(now);
    const [plan, rows, models, cloud, platform] = await Promise.all([
      this.db.customPlan.findUnique({ where: { userId }, select: { monthlyCapCents: true } }),
      this.db.usageCharge.groupBy({
        by: ['modelKey', 'status'],
        where: { userId, status: { in: ['held', 'captured'] }, createdAt: { gte: since } },
        _sum: { priceMicros: true },
        _count: { _all: true },
      }),
      this.deps.models.list({ capability: 'image' }),
      this.db.cloudCharge.aggregate({
        where: { userId, day: { gte: since } },
        _sum: { priceMicros: true },
      }),
      this.db.platformFee.findUnique({
        where: { userId_month: { userId, month: monthOf(since) } },
        select: { priceMicros: true },
      }),
    ]);
    const names = new Map(models.map((m) => [m.key, m.displayName]));
    const captured = rows.filter((r) => r.status === 'captured');
    const pricing = { fxRate: this.deps.fxRate };

    return {
      active: Boolean(plan),
      monthlyCapEur: plan?.monthlyCapCents == null ? null : plan.monthlyCapCents / 100,
      month: `${since.getUTCFullYear()}-${String(since.getUTCMonth() + 1).padStart(2, '0')}`,
      spentEur: round2(microsToEur(captured.reduce((sum, r) => sum + (r._sum.priceMicros ?? 0), 0))),
      heldEur: round2(microsToEur(rows.filter((r) => r.status === 'held').reduce((sum, r) => sum + (r._sum.priceMicros ?? 0), 0))),
      images: captured.reduce((sum, r) => sum + r._count._all, 0),
      cloudEur: round2(microsToEur(cloud._sum.priceMicros ?? 0)),
      platformEur: round2(microsToEur(platform?.priceMicros ?? 0)),
      byModel: mergeLines(
        captured.map((r) => ({
          modelKey: r.modelKey,
          images: r._count._all,
          totalMicros: r._sum.priceMicros ?? 0,
        })),
      ).map((line) => ({
        modelKey: line.modelKey,
        displayName: names.get(line.modelKey) ?? line.modelKey,
        images: line.images,
        eur: round2(microsToEur(line.totalMicros)),
      })),
      prices: (await Promise.all(models.map(async (m) => [m, await this.estimate(m, 'direct'), await this.estimate(m, 'batch')] as const))).flatMap(([m, direct, batch]) => {
        // About what an image costs (recent average + headroom); what's billed comes from each image's own tokens.
        if (direct === null || batch === null) return [];
        return [
          {
            modelKey: m.key,
            displayName: m.displayName,
            directEur: round4(microsToEur(usagePriceMicros(direct, pricing))),
            batchEur: round4(microsToEur(usagePriceMicros(batch, pricing))),
          },
        ];
      }),
    };
  }

  /** USD per image as the Studio would hold it, for the price list. */
  private async estimate(model: ModelSpec, delivery: Delivery): Promise<number | null> {
    if (this.deps.costs) return (await this.deps.costs.estimateImage({ modelKey: model.key, delivery })).usd;
    const typical = estimatedImageCostUsd(model, delivery);
    return typical === null ? null : typical * ESTIMATE_HEADROOM;
  }

  // ---- UsagePricer (the Studio's "± € per image") ----

  async priceEur(userId: string, providerCostUsd: number): Promise<number | null> {
    const plan = await this.db.customPlan.findUnique({ where: { userId }, select: { userId: true } });
    if (!plan) return null;
    return microsToEur(usagePriceMicros(providerCostUsd, { fxRate: this.deps.fxRate }));
  }

  // ---- UsageChargeReader (generation's usage report, a job's real cost) ----

  async capturedFor(userId: string, itemIds: readonly string[]): Promise<Map<string, number>> {
    const rows = await this.db.usageCharge.findMany({
      where: { userId, status: 'captured', id: { in: [...itemIds] } },
      select: { id: true, priceMicros: true },
    });
    return new Map(rows.map((r) => [r.id, r.priceMicros]));
  }

  async capturedBetween(userId: string, from: Date, to: Date): Promise<Map<string, number>> {
    const rows = await this.db.usageCharge.findMany({
      where: { userId, status: 'captured', createdAt: { gte: from, lt: to } },
      select: { id: true, priceMicros: true },
    });
    return new Map(rows.map((r) => [r.id, r.priceMicros]));
  }

  async monthCosts(userId: string, month: string): Promise<MonthCostsRow | null> {
    const from = new Date(`${month}-01T00:00:00Z`);
    const to = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 1));
    const [plan, cloud, platform, held] = await Promise.all([
      this.db.customPlan.findUnique({ where: { userId }, select: { monthlyCapCents: true } }),
      this.db.cloudCharge.findMany({
        where: { userId, day: { gte: from, lt: to } },
        select: { day: true, storageGibDays: true, egressGib: true, computeSeconds: true, storageMicros: true, egressMicros: true, computeMicros: true },
        orderBy: { day: 'asc' },
      }),
      this.db.platformFee.findUnique({ where: { userId_month: { userId, month } }, select: { priceMicros: true, days: true, daysInMonth: true } }),
      this.db.usageCharge.aggregate({ where: { userId, status: 'held', createdAt: { gte: from, lt: to } }, _sum: { priceMicros: true } }),
    ]);
    if (!plan && cloud.length === 0 && !platform) return null;
    return {
      cloud: cloud.map(({ day, ...row }) => ({ day: day.toISOString().slice(0, 10), ...row })),
      platform,
      monthlyCapEur: plan?.monthlyCapCents == null ? null : plan.monthlyCapCents / 100,
      heldMicros: held._sum.priceMicros ?? 0,
    };
  }

  // ---- UsageStatements (billing) ----

  async usersWithUninvoiced(before: Date): Promise<string[]> {
    const [images, cloud, platform] = await Promise.all([
      this.db.usageCharge.findMany({
        where: { status: 'captured', invoiceId: null, createdAt: { lt: before } },
        distinct: ['userId'],
        select: { userId: true },
      }),
      this.db.cloudCharge.findMany({
        where: { invoiceId: null, day: { lt: before } },
        distinct: ['userId'],
        select: { userId: true },
      }),
      this.db.platformFee.findMany({
        where: { invoiceId: null, month: { lt: monthOf(before) } },
        distinct: ['userId'],
        select: { userId: true },
      }),
    ]);
    return [...new Set([...images, ...cloud, ...platform].map((r) => r.userId))];
  }

  async pending(userId: string, before: Date): Promise<UsageLine[]> {
    return this.lines(this.db, userId, before, null);
  }

  async claim(handle: UsageTx, userId: string, before: Date, invoiceId: string): Promise<UsageLine[]> {
    const tx = handle as TxClient;
    await tx.usageCharge.updateMany({
      where: { userId, status: 'captured', invoiceId: null, createdAt: { lt: before } },
      data: { invoiceId },
    });
    await tx.cloudCharge.updateMany({
      where: { userId, invoiceId: null, day: { lt: before } },
      data: { invoiceId },
    });
    await tx.platformFee.updateMany({
      where: { userId, invoiceId: null, month: { lt: monthOf(before) } },
      data: { invoiceId },
    });
    return this.lines(tx, userId, before, invoiceId);
  }

  async invoiceLines(invoiceId: string): Promise<UsageLine[]> {
    const [rows, cloud, platform] = await Promise.all([
      this.db.usageCharge.groupBy({
        by: ['modelKey'],
        where: { invoiceId },
        _sum: { priceMicros: true },
        _count: { _all: true },
      }),
      this.db.cloudCharge.aggregate({
        where: { invoiceId },
        _sum: { storageMicros: true, egressMicros: true, computeMicros: true },
        _count: { _all: true },
      }),
      this.db.platformFee.findMany({
        where: { invoiceId },
        select: { month: true, priceMicros: true },
        orderBy: { month: 'asc' },
      }),
    ]);
    return [
      ...mergeLines(
        rows.map((r) => ({
          modelKey: r.modelKey,
          images: r._count._all,
          totalMicros: r._sum.priceMicros ?? 0,
        })),
      ),
      ...cloudLines(cloud),
      ...platformLines(platform),
    ];
  }

  private async lines(client: DbClient | TxClient, userId: string, before: Date, invoiceId: string | null): Promise<UsageLine[]> {
    const [rows, cloud, platform] = await Promise.all([
      client.usageCharge.groupBy({
        by: ['modelKey'],
        where: { userId, status: 'captured', invoiceId, createdAt: { lt: before } },
        _sum: { priceMicros: true },
        _count: { _all: true },
      }),
      client.cloudCharge.aggregate({
        where: { userId, invoiceId, day: { lt: before } },
        _sum: { storageMicros: true, egressMicros: true, computeMicros: true },
        _count: { _all: true },
      }),
      client.platformFee.findMany({
        where: { userId, invoiceId, month: { lt: monthOf(before) } },
        select: { month: true, priceMicros: true },
        orderBy: { month: 'asc' },
      }),
    ]);
    return [
      ...mergeLines(
        rows.map((r) => ({
          modelKey: r.modelKey,
          images: r._count._all,
          totalMicros: r._sum.priceMicros ?? 0,
        })),
      ),
      ...cloudLines(cloud),
      ...platformLines(platform),
    ];
  }
}

/** One invoice line per cloud cost kind with an amount (days = booked days). */
function cloudLines(sum: { _sum: { storageMicros: number | null; egressMicros: number | null; computeMicros: number | null }; _count: { _all: number } }): UsageLine[] {
  const totals = {
    storage: sum._sum.storageMicros ?? 0,
    egress: sum._sum.egressMicros ?? 0,
    compute: sum._sum.computeMicros ?? 0,
  };
  return CLOUD_COST_KINDS.filter((kind) => totals[kind] > 0).map((kind) => ({
    modelKey: `cloud:${kind}`,
    images: 0,
    totalMicros: totals[kind],
    cloud: { kind, days: sum._count._all },
  }));
}

/** One invoice line per platform fee month. */
function platformLines(fees: readonly { month: string; priceMicros: number }[]): UsageLine[] {
  return fees
    .filter((f) => f.priceMicros > 0)
    .map((f) => ({ modelKey: `platform:${f.month}`, images: 0, totalMicros: f.priceMicros, platform: { month: f.month } }));
}
