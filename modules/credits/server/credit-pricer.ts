import type { DbClient } from '@ellie/db';
import { DEFAULT_CREDIT_VALUE_EUR, creditsForCost, type CreditPricer, type CreditRates, type CreditSettingsDto } from '../contracts';

const SETTINGS_ID = 'default';
/** An admin change reaches every process within this time (API and worker cache it). */
const CACHE_MS = 60_000;

/**
 * The credit value lives in `credit_settings` (one row); the USD→EUR rate comes from the
 * environment. Holds store the rates they were priced at, so a change never re-prices a hold.
 */
export class PrismaCreditPricer implements CreditPricer {
  private cached: { rates: CreditRates; at: number } | null = null;

  constructor(
    private readonly db: DbClient,
    private readonly fxRate: number,
    private readonly now: () => number = Date.now,
  ) {}

  async rates(): Promise<CreditRates> {
    if (this.cached && this.now() - this.cached.at < CACHE_MS) return this.cached.rates;
    const row = await this.db.creditSettings.findUnique({ where: { id: SETTINGS_ID }, select: { creditValueEur: true } });
    const rates = { fxRate: this.fxRate, creditValueEur: row?.creditValueEur ?? DEFAULT_CREDIT_VALUE_EUR };
    this.cached = { rates, at: this.now() };
    return rates;
  }

  async creditsFor(costUsd: number | null): Promise<number | null> {
    if (costUsd === null) return null;
    return creditsForCost(costUsd, await this.rates());
  }

  async settings(): Promise<CreditSettingsDto> {
    const row = await this.db.creditSettings.findUnique({ where: { id: SETTINGS_ID }, select: { creditValueEur: true, updatedAt: true } });
    return { creditValueEur: row?.creditValueEur ?? DEFAULT_CREDIT_VALUE_EUR, fxRate: this.fxRate, updatedAt: row?.updatedAt.toISOString() ?? null };
  }

  async update(adminId: string, creditValueEur: number): Promise<CreditSettingsDto> {
    await this.db.creditSettings.upsert({
      where: { id: SETTINGS_ID },
      create: { id: SETTINGS_ID, creditValueEur, updatedBy: adminId },
      update: { creditValueEur, updatedBy: adminId },
    });
    this.cached = null;
    return this.settings();
  }
}
