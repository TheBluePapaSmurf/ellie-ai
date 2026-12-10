import { randomUUID } from 'node:crypto';
import type { Redis } from 'ioredis';
import type { DbClient } from '@ellie/db';
import type { Logger } from '@ellie/observability';
import type { StoragePort } from '@ellie/storage';
import { bytesPerOwner, parseComputeField, utcDay } from '../domain/usage';
import { tallyUsageLog, usageLogDayPrefix, type EgressTally } from '../domain/usage-log';
import { computeKey } from './redis-cloud-meter';

const FLUSHING = 'cloud-usage:flushing:';
const STORAGE_DONE = 'cloud-usage:storage-counted';
/** The bucket is listed at most this often (listing costs operations and time as it grows). */
const STORAGE_EVERY_SECONDS = 6 * 3600;
const USER_PREFIXES = ['users/', 'uploads/'];
const DAY_MS = 86_400_000;

export interface CloudUsageCollectorDeps {
  db: DbClient;
  redis: Redis;
  /** The media bucket (user objects live under users/<id>/ and uploads/<id>/). */
  storage: StoragePort;
  /** The bucket with the media bucket's usage logs; null = egress isn't measured. */
  usageLogs: { storage: StoragePort; prefix: string } | null;
  logger: Pick<Logger, 'info' | 'warn'>;
  now?: () => Date;
}

/**
 * Turns measurements into `cloud_usage_days` rows (worker, hourly, idempotent): buffered compute
 * time from Redis, a storage snapshot per user, and signed-URL egress from the usage logs.
 */
export class CloudUsageCollector {
  constructor(private readonly deps: CloudUsageCollectorDeps) {}

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  async run(): Promise<void> {
    const { logger } = this.deps;
    await this.flushCompute().catch((error: unknown) => logger.warn({ err: error }, 'cloud usage: compute flush failed'));
    if (await this.deps.redis.set(STORAGE_DONE, '1', 'EX', STORAGE_EVERY_SECONDS, 'NX')) {
      await this.countStorage().catch(async (error: unknown) => {
        await this.deps.redis.del(STORAGE_DONE);
        logger.warn({ err: error }, 'cloud usage: storage count failed');
      });
    }
    const today = utcDay(this.now());
    const yesterday = utcDay(new Date(this.now().getTime() - DAY_MS));
    await this.collectEgress([yesterday, today]).catch((error: unknown) => logger.warn({ err: error }, 'cloud usage: egress count failed'));
  }

  /**
   * Moves each day's Redis hash aside under a batch id, adds it to the table together with that
   * id (one transaction), then deletes it. A batch whose id is already recorded was applied before
   * a crash and is only deleted, so nothing is counted twice.
   */
  async flushCompute(): Promise<number> {
    const { redis } = this.deps;
    for (const key of await this.keys(`${computeKey('')}*`)) {
      const day = key.slice(computeKey('').length);
      await redis.rename(key, `${FLUSHING}${day}:${randomUUID()}`).catch(() => undefined); // gone meanwhile: fine
    }
    let applied = 0;
    for (const batch of await this.keys(`${FLUSHING}*`)) {
      const [day, id] = batch.slice(FLUSHING.length).split(':') as [string, string];
      const fields = await redis.hgetall(batch);
      const perUser = new Map<string, { api: number; worker: number }>();
      for (const [field, value] of Object.entries(fields)) {
        const parsed = parseComputeField(field);
        if (!parsed) continue;
        const row = perUser.get(parsed.userId) ?? { api: 0, worker: 0 };
        row[parsed.service] += Number(value) || 0;
        perUser.set(parsed.userId, row);
      }
      await this.deps.db.$transaction(async (tx) => {
        const inserted = await tx.$executeRaw`INSERT INTO cloud_usage_flushes (id) VALUES (${`${day}:${id}`}) ON CONFLICT DO NOTHING`;
        if (inserted === 0 || perUser.size === 0) return;
        const users = [...perUser.keys()];
        await tx.$executeRaw`
          INSERT INTO cloud_usage_days (user_id, day, api_ms, worker_ms, updated_at)
          SELECT u, ${day}::date, a, w, now()
          FROM unnest(${users}::text[], ${users.map((u) => perUser.get(u)!.api)}::bigint[], ${users.map((u) => perUser.get(u)!.worker)}::bigint[]) AS t(u, a, w)
          ON CONFLICT (user_id, day) DO UPDATE SET
            api_ms = cloud_usage_days.api_ms + excluded.api_ms,
            worker_ms = cloud_usage_days.worker_ms + excluded.worker_ms,
            updated_at = now()`;
        applied += users.length;
      });
      await redis.del(batch);
    }
    return applied;
  }

  /** Bytes per user right now, stored as today's storage (byte-days). Shared objects are left out. */
  async countStorage(): Promise<Map<string, number>> {
    const totals = new Map<string, number>();
    for (const prefix of USER_PREFIXES) {
      for await (const page of this.deps.storage.listObjects(prefix)) {
        bytesPerOwner(page.map((o) => ({ key: o.key, bytes: o.sizeBytes })), totals);
      }
    }
    const day = utcDay(this.now());
    await this.setColumn('storage_bytes', day, totals);
    return totals;
  }

  /**
   * Signed-URL egress per user for these days, recounted from all of their usage logs (and the next
   * day's, where a late request lands). Without a log bucket nothing is written: egress stays null.
   */
  async collectEgress(days: readonly string[]): Promise<EgressTally | null> {
    const logs = this.deps.usageLogs;
    if (!logs) return null;
    const tally: EgressTally = { byDay: new Map(), unownedBytes: 0 };
    const read = new Set<string>();
    for (const day of new Set(days.flatMap((d) => [d, utcDay(new Date(Date.parse(`${d}T00:00:00Z`) + DAY_MS))]))) {
      for await (const page of logs.storage.listObjects(usageLogDayPrefix(logs.prefix, day))) {
        for (const object of page) {
          if (read.has(object.key)) continue;
          read.add(object.key);
          tallyUsageLog((await logs.storage.getObject(object.key)).toString('utf8'), tally);
        }
      }
    }
    for (const day of days) await this.setColumn('egress_bytes', day, tally.byDay.get(day) ?? new Map(), true);
    return tally;
  }

  /**
   * Sets a measured column for a day. With `zeroOthers`, rows of that day missing from `values`
   * get 0 (measured: nothing downloaded) instead of staying null.
   */
  private async setColumn(column: 'storage_bytes' | 'egress_bytes', day: string, values: Map<string, number>, zeroOthers = false): Promise<void> {
    const users = [...values.keys()];
    const bytes = users.map((u) => Math.round(values.get(u)!));
    await this.deps.db.$transaction(async (tx) => {
      if (column === 'storage_bytes') {
        if (users.length > 0) {
          await tx.$executeRaw`
            INSERT INTO cloud_usage_days (user_id, day, storage_bytes, updated_at)
            SELECT u, ${day}::date, b, now() FROM unnest(${users}::text[], ${bytes}::bigint[]) AS t(u, b)
            ON CONFLICT (user_id, day) DO UPDATE SET storage_bytes = excluded.storage_bytes, updated_at = now()`;
        }
        await tx.$executeRaw`UPDATE cloud_usage_days SET storage_bytes = 0, updated_at = now() WHERE day = ${day}::date AND NOT (user_id = ANY(${users}::text[]))`;
        return;
      }
      if (users.length > 0) {
        await tx.$executeRaw`
          INSERT INTO cloud_usage_days (user_id, day, egress_bytes, updated_at)
          SELECT u, ${day}::date, b, now() FROM unnest(${users}::text[], ${bytes}::bigint[]) AS t(u, b)
          ON CONFLICT (user_id, day) DO UPDATE SET egress_bytes = excluded.egress_bytes, updated_at = now()`;
      }
      if (zeroOthers) {
        await tx.$executeRaw`UPDATE cloud_usage_days SET egress_bytes = 0, updated_at = now() WHERE day = ${day}::date AND NOT (user_id = ANY(${users}::text[]))`;
      }
    });
  }

  private async keys(pattern: string): Promise<string[]> {
    const found: string[] = [];
    let cursor = '0';
    do {
      const [next, batch] = await this.deps.redis.scan(cursor, 'MATCH', pattern, 'COUNT', 200);
      cursor = next;
      found.push(...batch);
    } while (cursor !== '0');
    return found;
  }
}
