import type { DbClient } from '@ellie/db';
import {
  DEFAULT_CLOUD_PRICES,
  type CloudPriceSource,
  type CloudPrices,
  type CloudPricesDto,
  type CloudPricesInput,
} from '../contracts';

const ID = 'default';

/** The admin-set unit prices (no cache: read once per booking run and per admin page). */
export class PrismaCloudPrices implements CloudPriceSource {
  constructor(private readonly db: DbClient) {}

  async current(): Promise<CloudPrices> {
    const { updatedAt: _ignored, ...prices } = await this.settings();
    return prices;
  }

  async settings(): Promise<CloudPricesDto> {
    const row = await this.db.cloudPriceSettings.findUnique({ where: { id: ID } });
    if (!row) return { ...DEFAULT_CLOUD_PRICES, updatedAt: null };
    return {
      storageUsdPerGibMonth: row.storageUsdPerGibMonth,
      egressUsdPerGib: row.egressUsdPerGib,
      apiUsdPerVcpuSecond: row.apiUsdPerVcpuSecond,
      apiUsdPerGibSecond: row.apiUsdPerGibSecond,
      workerUsdPerVcpuSecond: row.workerUsdPerVcpuSecond,
      workerUsdPerGibSecond: row.workerUsdPerGibSecond,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  /** New prices apply to days not booked yet; booked days keep the prices they were booked at. */
  async update(adminId: string, input: CloudPricesInput): Promise<CloudPricesDto> {
    await this.db.cloudPriceSettings.upsert({
      where: { id: ID },
      create: { id: ID, ...input, updatedBy: adminId },
      update: { ...input, updatedBy: adminId },
    });
    return this.settings();
  }
}
