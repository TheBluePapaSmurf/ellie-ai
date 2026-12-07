import { NotFoundError } from '@ellie/core';
import type { DbClient, TxClient } from '@ellie/db';
import type { UserDirectory } from '@ellie/mod-auth/contracts';
import { costPerImageUsd, type ModelSource } from '@ellie/mod-models/contracts';
import {
  microsToEur,
  monthStartUtc,
  usagePriceMicros,
  type AdminCustomPlanDto,
  type AssignCustomPlanInput,
  type CustomPlanDirectory,
  type CustomPlanListener,
  type CustomPlanMembers,
  type CustomPlanUsageDto,
  type UsageLine,
  type UsageStatements,
  type UsageTx,
} from '../contracts';
import { bpsToPct, eurToCents, pctToBps } from '../domain/cap';
import { mergeLines } from '../domain/usage';

export interface CustomPlanServiceDeps {
  db: DbClient;
  models: ModelSource;
  users: UserDirectory;
  fxRate: number;
  now?: () => Date;
  /** Told after an assignment (products copies the admin's library). */
  listener?: CustomPlanListener | null;
  /** Where a failing listener is reported; it never undoes the assignment. */
  onListenerError?: (error: unknown) => void;
}

const round2 = (eur: number): number => Math.round(eur * 100) / 100;
/** Prices per image are shown to 4 decimals (fractions of a cent matter at cost). */
const round4 = (eur: number): number => Math.round(eur * 10_000) / 10_000;

/**
 * Custom plans: the admin write path (assign/remove), the user's usage summary, the admin
 * directory read port and the statements billing invoices from.
 */
export class CustomPlanService implements CustomPlanDirectory, CustomPlanMembers, UsageStatements {
  constructor(private readonly deps: CustomPlanServiceDeps) {}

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
      marginBps: pctToBps(input.marginPct),
      monthlyCapCents: input.monthlyCapEur === null ? null : eurToCents(input.monthlyCapEur),
    };
    await this.db.customPlan.upsert({
      where: { userId },
      create: { userId, ...terms, assignedBy: adminId },
      update: { ...terms, assignedBy: adminId },
    });
    if (this.deps.listener) {
      await this.deps.listener.onAssigned(userId, adminId).catch((error: unknown) => this.deps.onListenerError?.(error));
    }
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

  async membersOf(adminId: string): Promise<string[]> {
    const rows = await this.db.customPlan.findMany({ where: { assignedBy: adminId }, select: { userId: true } });
    return rows.map((r) => r.userId).filter((id) => id !== adminId);
  }

  async libraryAdmins(): Promise<string[]> {
    const rows = await this.db.customPlan.findMany({ distinct: ['assignedBy'], select: { assignedBy: true } });
    return rows.map((r) => r.assignedBy);
  }

  async forUsers(userIds: readonly string[]): Promise<AdminCustomPlanDto[]> {
    if (userIds.length === 0) return [];
    const ids = [...userIds];
    const [plans, spent] = await Promise.all([
      this.db.customPlan.findMany({ where: { userId: { in: ids } }, select: { userId: true, marginBps: true, monthlyCapCents: true, createdAt: true } }),
      this.db.usageCharge.groupBy({
        by: ['userId'],
        where: { userId: { in: ids }, status: { in: ['held', 'captured'] }, createdAt: { gte: monthStartUtc(this.now()) } },
        _sum: { priceMicros: true },
      }),
    ]);
    const spentBy = new Map(spent.map((s) => [s.userId, s._sum.priceMicros ?? 0]));
    return plans.map((p) => ({
      userId: p.userId,
      marginPct: bpsToPct(p.marginBps),
      monthlyCapEur: p.monthlyCapCents === null ? null : p.monthlyCapCents / 100,
      monthSpentEur: round2(microsToEur(spentBy.get(p.userId) ?? 0)),
      assignedAt: p.createdAt.toISOString(),
    }));
  }

  // ---- The user's own view ----

  async usage(userId: string): Promise<CustomPlanUsageDto> {
    const now = this.now();
    const since = monthStartUtc(now);
    const [plan, rows, models] = await Promise.all([
      this.db.customPlan.findUnique({ where: { userId }, select: { marginBps: true, monthlyCapCents: true } }),
      this.db.usageCharge.groupBy({
        by: ['modelKey', 'status'],
        where: { userId, status: { in: ['held', 'captured'] }, createdAt: { gte: since } },
        _sum: { priceMicros: true },
        _count: { _all: true },
      }),
      this.deps.models.list({ capability: 'image' }),
    ]);
    const names = new Map(models.map((m) => [m.key, m.displayName]));
    const captured = rows.filter((r) => r.status === 'captured');
    const marginBps = plan?.marginBps ?? 0;
    const pricing = { fxRate: this.deps.fxRate, marginBps };

    return {
      active: Boolean(plan),
      marginPct: bpsToPct(marginBps),
      monthlyCapEur: plan?.monthlyCapCents == null ? null : plan.monthlyCapCents / 100,
      month: `${since.getUTCFullYear()}-${String(since.getUTCMonth() + 1).padStart(2, '0')}`,
      spentEur: round2(microsToEur(captured.reduce((sum, r) => sum + (r._sum.priceMicros ?? 0), 0))),
      heldEur: round2(microsToEur(rows.filter((r) => r.status === 'held').reduce((sum, r) => sum + (r._sum.priceMicros ?? 0), 0))),
      images: captured.reduce((sum, r) => sum + r._count._all, 0),
      byModel: mergeLines(captured.map((r) => ({ modelKey: r.modelKey, images: r._count._all, totalMicros: r._sum.priceMicros ?? 0 }))).map((line) => ({
        modelKey: line.modelKey,
        displayName: names.get(line.modelKey) ?? line.modelKey,
        images: line.images,
        eur: round2(microsToEur(line.totalMicros)),
      })),
      prices: models.flatMap((m) => {
        const cost = costPerImageUsd(m);
        if (cost === null) return [];
        return [
          {
            modelKey: m.key,
            displayName: m.displayName,
            directEur: round4(microsToEur(usagePriceMicros(cost, pricing))),
            batchEur: round4(microsToEur(usagePriceMicros(cost / 2, pricing))),
          },
        ];
      }),
    };
  }

  // ---- UsageStatements (billing) ----

  async usersWithUninvoiced(before: Date): Promise<string[]> {
    const rows = await this.db.usageCharge.findMany({
      where: { status: 'captured', invoiceId: null, createdAt: { lt: before } },
      distinct: ['userId'],
      select: { userId: true },
    });
    return rows.map((r) => r.userId);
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
    return this.lines(tx, userId, before, invoiceId);
  }

  async invoiceLines(invoiceId: string): Promise<UsageLine[]> {
    const rows = await this.db.usageCharge.groupBy({ by: ['modelKey'], where: { invoiceId }, _sum: { priceMicros: true }, _count: { _all: true } });
    return mergeLines(rows.map((r) => ({ modelKey: r.modelKey, images: r._count._all, totalMicros: r._sum.priceMicros ?? 0 })));
  }

  private async lines(client: DbClient | TxClient, userId: string, before: Date, invoiceId: string | null): Promise<UsageLine[]> {
    const rows = await client.usageCharge.groupBy({
      by: ['modelKey'],
      where: { userId, status: 'captured', invoiceId, createdAt: { lt: before } },
      _sum: { priceMicros: true },
      _count: { _all: true },
    });
    return mergeLines(rows.map((r) => ({ modelKey: r.modelKey, images: r._count._all, totalMicros: r._sum.priceMicros ?? 0 })));
  }
}
