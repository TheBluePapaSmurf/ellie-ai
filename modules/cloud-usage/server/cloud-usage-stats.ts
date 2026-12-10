import type { DbClient } from '@ellie/db';
import { GIB, cloudCostUsd, type CloudCostStats, type CloudMonthUsage, type CloudPriceSource, type CloudUsageRow, type CloudUsageStats } from '../contracts';

export class PrismaCloudUsageStats implements CloudUsageStats, CloudCostStats {
  /** `pricing` is only needed for `costByUserDay`. */
  constructor(
    private readonly db: DbClient,
    private readonly pricing?: { prices: CloudPriceSource; fxRate: number },
  ) {}

  async costByUserDay(since: Date): Promise<{ userId: string; day: string; costMicroEur: number }[]> {
    if (!this.pricing) throw new Error('PrismaCloudUsageStats: no pricing configured');
    const [rows, prices] = await Promise.all([this.byUserDay(since), this.pricing.prices.current()]);
    return rows.map((r) => {
      const usd = cloudCostUsd(r, prices);
      return {
        userId: r.userId,
        day: r.day,
        costMicroEur: Math.round((usd.storage + usd.egress + usd.compute) * this.pricing!.fxRate * 1_000_000),
      };
    });
  }

  async monthByUser(month: string): Promise<CloudMonthUsage[]> {
    if (!this.pricing) throw new Error('PrismaCloudUsageStats: no pricing configured');
    const [rows, prices] = await Promise.all([
      this.db.$queryRaw<{ user_id: string; storage: bigint | null; egress: bigint | null; api_ms: bigint | null; worker_ms: bigint | null }[]>`
        SELECT user_id, SUM(storage_bytes)::bigint AS storage, SUM(egress_bytes)::bigint AS egress,
               SUM(api_ms)::bigint AS api_ms, SUM(worker_ms)::bigint AS worker_ms
        FROM cloud_usage_days WHERE to_char(day, 'YYYY-MM') = ${month}
        GROUP BY user_id ORDER BY user_id`,
      this.pricing.prices.current(),
    ]);
    const fx = this.pricing.fxRate;
    const day = `${month}-01`; // same month = same days-in-month for the storage price
    return rows.map((r) => {
      const storageBytes = Number(r.storage ?? 0);
      const egressBytes = Number(r.egress ?? 0);
      const apiMs = Number(r.api_ms ?? 0);
      const workerMs = Number(r.worker_ms ?? 0);
      const base = cloudCostUsd({ day, storageBytes, egressBytes, apiMs: 0, workerMs: 0 }, prices);
      const api = cloudCostUsd({ day, storageBytes: 0, egressBytes: 0, apiMs, workerMs: 0 }, prices).compute;
      const worker = cloudCostUsd({ day, storageBytes: 0, egressBytes: 0, apiMs: 0, workerMs }, prices).compute;
      return {
        userId: r.user_id,
        storageGibDays: storageBytes / GIB,
        egressGib: egressBytes / GIB,
        apiSeconds: apiMs / 1000,
        workerSeconds: workerMs / 1000,
        storageEur: base.storage * fx,
        egressEur: base.egress * fx,
        apiEur: api * fx,
        workerEur: worker * fx,
      };
    });
  }

  async byUserDay(since: Date): Promise<CloudUsageRow[]> {
    const rows = await this.db.cloudUsageDay.findMany({
      where: { day: { gte: new Date(since.toISOString().slice(0, 10)) } },
      orderBy: [{ day: 'desc' }, { userId: 'asc' }],
      select: { userId: true, day: true, storageBytes: true, egressBytes: true, apiMs: true, workerMs: true },
    });
    return rows.map((r) => ({
      userId: r.userId,
      day: r.day.toISOString().slice(0, 10),
      storageBytes: r.storageBytes === null ? null : Number(r.storageBytes),
      egressBytes: r.egressBytes === null ? null : Number(r.egressBytes),
      apiMs: Number(r.apiMs),
      workerMs: Number(r.workerMs),
    }));
  }

  async forDay(day: string, userIds: readonly string[]): Promise<CloudUsageRow[]> {
    if (userIds.length === 0) return [];
    const ids = [...userIds];
    // The day's row (if any) plus each user's latest storage count up to that day.
    const rows = await this.db.$queryRaw<
      {
        user_id: string;
        storage_bytes: bigint | null;
        egress_bytes: bigint | null;
        api_ms: bigint | null;
        worker_ms: bigint | null;
      }[]
    >`
      SELECT u.user_id, s.storage_bytes, d.egress_bytes, d.api_ms, d.worker_ms
      FROM unnest(${ids}::text[]) AS u(user_id)
      LEFT JOIN cloud_usage_days d ON d.user_id = u.user_id AND d.day = ${day}::date
      LEFT JOIN LATERAL (
        SELECT storage_bytes FROM cloud_usage_days
        WHERE user_id = u.user_id AND day <= ${day}::date AND storage_bytes IS NOT NULL
        ORDER BY day DESC LIMIT 1
      ) s ON true
      WHERE d.user_id IS NOT NULL OR s.storage_bytes IS NOT NULL`;
    return rows.map((r) => ({
      userId: r.user_id,
      day,
      storageBytes: r.storage_bytes === null ? null : Number(r.storage_bytes),
      egressBytes: r.egress_bytes === null ? null : Number(r.egress_bytes),
      apiMs: Number(r.api_ms ?? 0),
      workerMs: Number(r.worker_ms ?? 0),
    }));
  }
}
