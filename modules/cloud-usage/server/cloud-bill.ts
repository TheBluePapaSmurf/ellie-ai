import { BigQuery } from '@google-cloud/bigquery';
import type { Redis } from 'ioredis';
import type { DbClient } from '@ellie/db';
import type { Logger } from '@ellie/observability';
import type { CloudBillGroup, CloudBillGroupDto, CloudBillStats } from '../contracts';
import { groupBill, invoiceMonth, isTableId, type BillRow } from '../domain/billing-export';

/** Where bill rows come from (BigQuery in production, a fake in tests). */
export interface BillSource {
  rows(month: string): Promise<BillRow[]>;
}

/**
 * Reads the standard usage cost export (`gcp_billing_export_v1_…`): cost + credits per service and
 * our `ellie-service` label, for one invoice month of one project. Read-only; a few MB scanned.
 */
export class BigQueryBillSource implements BillSource {
  private readonly bigquery: BigQuery;

  constructor(
    private readonly table: string,
    private readonly projectId: string,
  ) {
    if (!isTableId(table)) throw new Error(`GCP_BILLING_EXPORT_TABLE must be project.dataset.table, got "${table}"`);
    this.bigquery = new BigQuery({ projectId });
  }

  async rows(month: string): Promise<BillRow[]> {
    const [rows] = await this.bigquery.query({
      query: `
        SELECT service.description AS service,
          (SELECT value FROM UNNEST(labels) WHERE key = 'ellie-service' LIMIT 1) AS ellie_service,
          currency,
          SUM(cost) + SUM(IFNULL((SELECT SUM(c.amount) FROM UNNEST(credits) c), 0)) AS cost,
          ANY_VALUE(currency_conversion_rate) AS usd_rate
        FROM \`${this.table}\`
        WHERE invoice.month = @month AND project.id = @project
        GROUP BY service, ellie_service, currency`,
      params: { month: invoiceMonth(month), project: this.projectId },
    });
    return (rows as { service: string; ellie_service: string | null; currency: string; cost: number; usd_rate: number | null }[]).map((r) => ({
      service: r.service,
      ellieService: r.ellie_service,
      cost: Number(r.cost),
      currency: r.currency,
      usdRate: Number(r.usd_rate ?? 1),
    }));
  }
}

const READ_KEY = 'cloud-usage:bill-read:';

/**
 * Stores the bill per month and group (worker, hourly job; each month read at most once a day).
 * This month always, last month during the first 5 days (the export settles about a day late).
 */
export class CloudBillImporter {
  constructor(
    private readonly deps: {
      db: DbClient;
      redis: Redis;
      source: BillSource | null;
      usdEurRate: number;
      logger: Pick<Logger, 'info' | 'warn'>;
      now?: () => Date;
    },
  ) {}

  async run(): Promise<void> {
    if (!this.deps.source) return;
    const now = this.deps.now?.() ?? new Date();
    const thisMonth = now.toISOString().slice(0, 7);
    const lastMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
    const months = now.getUTCDate() <= 5 ? [lastMonth, thisMonth] : [thisMonth];
    const today = now.toISOString().slice(0, 10);
    for (const month of months) {
      if (!(await this.deps.redis.set(`${READ_KEY}${month}:${today}`, '1', 'EX', 2 * 86_400, 'NX'))) continue;
      try {
        await this.read(month, now);
      } catch (error) {
        await this.deps.redis.del(`${READ_KEY}${month}:${today}`);
        this.deps.logger.warn({ err: error, month }, 'cloud bill: billing export not read');
      }
    }
  }

  /** Reads one month and replaces its stored groups. */
  async read(month: string, readAt = new Date()): Promise<number> {
    const rows = await this.deps.source!.rows(month);
    const groups = groupBill(rows, this.deps.usdEurRate);
    await this.deps.db.$transaction(async (tx) => {
      await tx.cloudBillMonth.deleteMany({ where: { month } });
      if (groups.size === 0) return;
      await tx.cloudBillMonth.createMany({
        data: [...groups].map(([group, g]) => ({ month, group, costMicros: BigInt(Math.round(g.eur * 1_000_000)), services: [...g.services].sort(), readAt })),
      });
    });
    this.deps.logger.info({ month, groups: groups.size }, 'cloud bill read');
    return groups.size;
  }
}

export class PrismaCloudBillStats implements CloudBillStats {
  constructor(
    private readonly db: DbClient,
    private readonly configured: boolean,
  ) {}

  exportConfigured(): boolean {
    return this.configured;
  }

  async month(month: string): Promise<CloudBillGroupDto[]> {
    const rows = await this.db.cloudBillMonth.findMany({ where: { month }, select: { group: true, costMicros: true, services: true }, orderBy: { costMicros: 'desc' } });
    return rows.map((r) => ({ group: r.group as CloudBillGroup, costEur: Number(r.costMicros) / 1_000_000, services: r.services }));
  }

  async activeUsers(month: string): Promise<number> {
    const [row] = await this.db.$queryRaw<{ n: bigint }[]>`
      SELECT count(DISTINCT user_id)::bigint AS n FROM cloud_usage_days
      WHERE to_char(day, 'YYYY-MM') = ${month} AND (api_ms > 0 OR worker_ms > 0)`;
    return Number(row?.n ?? 0);
  }

  async workerMs(month: string): Promise<number> {
    const [row] = await this.db.$queryRaw<{ ms: bigint | null }[]>`
      SELECT SUM(worker_ms)::bigint AS ms FROM cloud_usage_days WHERE to_char(day, 'YYYY-MM') = ${month}`;
    return Number(row?.ms ?? 0);
  }
}
