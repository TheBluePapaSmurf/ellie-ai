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
}
