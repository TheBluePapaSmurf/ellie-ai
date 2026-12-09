import type { DbClient } from '@ellie/db';
import type { CloudUsageRow, CloudUsageStats } from '../contracts';

export class PrismaCloudUsageStats implements CloudUsageStats {
  constructor(private readonly db: DbClient) {}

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
}
