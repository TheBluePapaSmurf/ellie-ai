import type { DbClient } from '@ellie/db';
import type { CreditStats } from '../contracts';

export class PrismaCreditStats implements CreditStats {
  constructor(private readonly db: DbClient) {}

  async totals(since: Date): Promise<{ granted: number; captured: number; expired: number }> {
    const [row] = await this.db.$queryRaw<{ granted: number; captured: number; expired: number }[]>`
      SELECT
        COALESCE(SUM(amount) FILTER (WHERE type = 'GRANT'), 0)::int AS granted,
        COALESCE(SUM(amount) FILTER (WHERE type = 'CAPTURE'), 0)::int AS captured,
        COALESCE(SUM(amount) FILTER (WHERE type = 'EXPIRE'), 0)::int AS expired
      FROM credit_transactions WHERE created_at >= ${since}`;
    // Stored in tenths of a credit.
    return row ? { granted: row.granted / 10, captured: row.captured / 10, expired: row.expired / 10 } : { granted: 0, captured: 0, expired: 0 };
  }

  async spentByUserDay(since: Date): Promise<{ userId: string; day: string; credits: number }[]> {
    const rows = await this.db.$queryRaw<{ user_id: string; day: string; tenths: number }[]>`
      SELECT user_id, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day, COALESCE(SUM(amount), 0)::int AS tenths
      FROM credit_transactions WHERE type = 'CAPTURE' AND created_at >= ${since}
      GROUP BY 1, 2 HAVING SUM(amount) > 0 ORDER BY 2, 1`;
    return rows.map((r) => ({ userId: r.user_id, day: r.day, credits: r.tenths / 10 }));
  }
}
