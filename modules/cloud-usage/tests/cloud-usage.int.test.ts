/**
 * Integration tests (PostgreSQL + Redis, `pnpm test:int`): compute time from Redis into the table
 * exactly once, the storage snapshot per user and signed-URL egress from the usage logs.
 * Redis: TEST_REDIS_URL, default database 15 of the local Redis (never the dev database 0).
 */
import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { newId } from '@ellie/core';
import { createPrismaClient, type DbClient } from '@ellie/db';
import { InMemoryStorage } from '@ellie/storage';
import { CloudUsageCollector, PrismaCloudUsageStats, RedisCloudMeter, computeKey } from '../server';

const RUN = Boolean(process.env.RUN_DB_TESTS && process.env.DATABASE_URL);
const REDIS_URL = process.env.TEST_REDIS_URL ?? 'redis://localhost:6379/15';

describe.runIf(RUN)('cloud usage collector (PostgreSQL + Redis)', () => {
  let db: DbClient;
  let redis: Redis;
  const users = [`test-${newId()}`, `test-${newId()}`];
  const [a, b] = users as [string, string];
  const now = new Date('2026-12-09T12:00:00Z');
  const today = '2026-12-09';
  const storage = new InMemoryStorage();
  const logs = new InMemoryStorage();
  const collector = () =>
    new CloudUsageCollector({ db, redis, storage, usageLogs: { storage: logs, prefix: 'media' }, logger: { info: () => undefined, warn: () => undefined }, now: () => now });
  const row = (userId: string) => db.cloudUsageDay.findUnique({ where: { userId_day: { userId, day: new Date(today) } } });

  beforeAll(async () => {
    db = createPrismaClient(process.env.DATABASE_URL!, { poolSize: 2 });
    redis = new Redis(REDIS_URL, { maxRetriesPerRequest: 3 });
  });

  beforeEach(async () => {
    await redis.flushdb();
    await db.cloudUsageDay.deleteMany({ where: { userId: { in: users } } });
  });

  afterAll(async () => {
    await db.cloudUsageDay.deleteMany({ where: { userId: { in: users } } });
    await db.cloudUsageFlush.deleteMany({ where: { id: { startsWith: today } } });
    await redis.flushdb();
    redis.disconnect();
    await db.$disconnect();
  });

  it('adds buffered compute time per user and day, once', async () => {
    const meter = new RedisCloudMeter(redis, undefined, 60_000, () => now);
    meter.addCompute('api', a, 1_200.4);
    meter.addCompute('api', a, 800);
    meter.addCompute('worker', a, 5_000);
    meter.addCompute('worker', b, 250);
    meter.addCompute('api', '', 999); // no user: ignored
    await meter.close();
    expect(await redis.hgetall(computeKey(today))).toEqual({ [`api|${a}`]: '2000', [`worker|${a}`]: '5000', [`worker|${b}`]: '250' });

    expect(await collector().flushCompute()).toBe(2);
    expect(await row(a)).toMatchObject({ apiMs: 2000n, workerMs: 5000n, storageBytes: null, egressBytes: null });
    expect(await row(b)).toMatchObject({ apiMs: 0n, workerMs: 250n });
    expect(await collector().flushCompute()).toBe(0); // drained

    // More time later the same day adds up.
    await redis.hincrby(computeKey(today), `api|${a}`, 500);
    await collector().flushCompute();
    expect((await row(a))!.apiMs).toBe(2500n);
  });

  it('a batch already applied before a crash is only cleared, never counted twice', async () => {
    await redis.hset(`cloud-usage:flushing:${today}:crashed`, `api|${a}`, '700');
    await db.cloudUsageFlush.create({ data: { id: `${today}:crashed` } }); // applied, but the key survived
    await redis.hset(`cloud-usage:flushing:${today}:pending`, `api|${a}`, '300'); // moved aside, not applied
    await collector().flushCompute();
    expect((await row(a))!.apiMs).toBe(300n);
    expect(await redis.keys('cloud-usage:*')).toEqual([]);
  });

  it('counts storage per user from their folders; shared files belong to nobody', async () => {
    await storage.putObject(`users/${a}/generations/j/i.webp`, Buffer.alloc(1_000), { contentType: 'image/webp' });
    await storage.putObject(`users/${a}/generations/j/i_512.webp`, Buffer.alloc(200), { contentType: 'image/webp' });
    await storage.putObject(`uploads/${a}/x`, Buffer.alloc(50), { contentType: 'image/png' });
    await storage.putObject('previews/styles/ugc.webp', Buffer.alloc(9_999), { contentType: 'image/webp' });
    await db.cloudUsageDay.create({ data: { userId: b, day: new Date(today), storageBytes: 123n } }); // deleted everything since
    const totals = await collector().countStorage();
    expect(totals.get(a)).toBe(1_250);
    expect((await row(a))!.storageBytes).toBe(1_250n);
    expect((await row(b))!.storageBytes).toBe(0n);
  });

  it('egress from the usage logs: signed downloads per user; without logs nothing is written', async () => {
    const header = '"time_micros","cs_method","cs_uri","sc_status","sc_bytes","cs_object"';
    const get = (iso: string, key: string, bytes: number) => `"${Date.parse(iso) * 1000}","GET","/m/${key}?X-Goog-Signature=s","200","${bytes}","${key}"`;
    await logs.putObject('media_usage_2026_12_09_10_00_00_x_v0', Buffer.from([header, get('2026-12-09T10:00:00Z', `users/${a}/1.webp`, 4_000)].join('\n')), { contentType: 'text/csv' });
    // A request just before midnight, delivered in the next day's first log.
    await logs.putObject('media_usage_2026_12_10_00_00_00_y_v0', Buffer.from([header, get('2026-12-09T23:59:30Z', `users/${a}/2.webp`, 1_000)].join('\n')), { contentType: 'text/csv' });
    await db.cloudUsageDay.create({ data: { userId: b, day: new Date(today), apiMs: 10n } });

    const tally = await collector().collectEgress([today]);
    expect(tally?.byDay.get(today)?.get(a)).toBe(5_000);
    expect((await row(a))!.egressBytes).toBe(5_000n);
    expect((await row(b))!.egressBytes).toBe(0n); // measured: nothing downloaded

    await collector().collectEgress([today]); // recounted, not added
    expect((await row(a))!.egressBytes).toBe(5_000n);

    const none = new CloudUsageCollector({ db, redis, storage, usageLogs: null, logger: { info: () => undefined, warn: () => undefined }, now: () => now });
    expect(await none.collectEgress([today])).toBeNull();

    const stats = (await new PrismaCloudUsageStats(db).byUserDay(new Date(today))).filter((r) => users.includes(r.userId));
    expect(stats).toEqual(
      expect.arrayContaining([{ userId: a, day: today, storageBytes: null, egressBytes: 5_000, apiMs: 0, workerMs: 0 }]),
    );
  });

  it('forDay: a day without a storage count takes the latest earlier one; users without any row are left out', async () => {
    await db.cloudUsageDay.create({
      data: { userId: a, day: new Date('2026-12-07'), storageBytes: 700n },
    });
    await db.cloudUsageDay.create({
      data: { userId: a, day: new Date(today), apiMs: 1_500n, egressBytes: 9n },
    });
    await db.cloudUsageDay.create({
      data: { userId: b, day: new Date('2026-12-10'), storageBytes: 5n },
    }); // later: not used
    const stats = new PrismaCloudUsageStats(db);
    expect(await stats.forDay(today, [a, b, 'nobody'])).toEqual([
      { userId: a, day: today, storageBytes: 700, egressBytes: 9, apiMs: 1_500, workerMs: 0 },
    ]);
    expect(await stats.forDay(today, [])).toEqual([]);
  });
});
