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
import { DEFAULT_CLOUD_PRICES, GIB, cloudCostUsd } from '../contracts';
import { CloudBillImporter, CloudUsageCollector, PrismaCloudBillStats, PrismaCloudUsageStats, RedisCloudMeter, computeKey, type BillSource } from '../server';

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

describe.runIf(RUN)('cloud bill (PostgreSQL + Redis)', () => {
  let db: DbClient;
  let redis: Redis;
  const users = [`test-${newId()}`, `test-${newId()}`, `test-${newId()}`];
  const month = '2031-05';
  const quiet = { info: () => undefined, warn: () => undefined };
  let reads: string[] = [];
  const source: BillSource = {
    rows: async (m) => {
      reads.push(m);
      return m === month
        ? [
            { service: 'Cloud SQL', ellieService: null, cost: 12.5, currency: 'EUR', usdRate: 0.92 },
            { service: 'Cloud Run', ellieService: 'worker', cost: 30, currency: 'EUR', usdRate: 0.92 },
            { service: 'Cloud Run', ellieService: 'api', cost: 2, currency: 'EUR', usdRate: 0.92 },
          ]
        : [];
    },
  };

  beforeAll(async () => {
    db = createPrismaClient(process.env.DATABASE_URL!, { poolSize: 2 });
    redis = new Redis(REDIS_URL, { maxRetriesPerRequest: 3 });
    await redis.flushdb();
  });

  afterAll(async () => {
    await db.cloudBillMonth.deleteMany({ where: { month: { gte: '2031' } } });
    await db.cloudUsageDay.deleteMany({ where: { userId: { in: users } } });
    await redis.flushdb();
    redis.disconnect();
    await db.$disconnect();
  });

  it('stores the bill per group, replacing an earlier read; each month at most once a day', async () => {
    const importer = (iso: string) => new CloudBillImporter({ db, redis, source, usdEurRate: 0.9, logger: quiet, now: () => new Date(iso) });
    await importer('2031-05-20T10:00:00Z').run();
    await importer('2031-05-20T11:00:00Z').run(); // same day: not read again
    expect(reads).toEqual([month]);
    // Early in the next month last month is read again too (the export settles late).
    reads = [];
    await importer('2031-06-02T10:00:00Z').run();
    expect(reads).toEqual([month, '2031-06']);

    const stats = new PrismaCloudBillStats(db, true);
    expect(await stats.month(month)).toEqual([
      { group: 'worker', costEur: 30, services: ['Cloud Run'] },
      { group: 'database', costEur: 12.5, services: ['Cloud SQL'] },
      { group: 'api', costEur: 2, services: ['Cloud Run'] },
    ]);
    expect(await stats.month('2031-06')).toEqual([]); // read, nothing in it: no rows
  });

  it('a configured export without data leaves nothing; no export = no reads at all', async () => {
    const none = new CloudBillImporter({ db, redis, source: null, usdEurRate: 0.9, logger: quiet, now: () => new Date('2031-07-03T00:00:00Z') });
    await none.run();
    expect(await db.cloudBillMonth.count({ where: { month: { in: ['2031-06', '2031-07'] } } })).toBe(0);
    expect(new PrismaCloudBillStats(db, false).exportConfigured()).toBe(false);
  });

  it('active users (any API or worker time) and worker job time of a month', async () => {
    const [a, b, c] = users as [string, string, string];
    await db.cloudUsageDay.createMany({
      data: [
        { userId: a, day: new Date('2031-05-01'), storageBytes: 10, apiMs: 100, workerMs: 0 },
        { userId: a, day: new Date('2031-05-02'), apiMs: 0, workerMs: 4_000 },
        { userId: b, day: new Date('2031-05-31'), apiMs: 0, workerMs: 6_000 },
        { userId: c, day: new Date('2031-05-15'), storageBytes: 999, apiMs: 0, workerMs: 0 }, // storage only: not active
        { userId: c, day: new Date('2031-06-01'), apiMs: 5, workerMs: 50 }, // next month
      ],
    });
    const stats = new PrismaCloudBillStats(db, true);
    expect(await stats.activeUsers(month)).toBe(2);
    expect(await stats.workerMs(month)).toBe(10_000);
  });

  it("a month's usage per user, priced per kind at the current unit prices (admin check)", async () => {
    const [a, b] = users as [string, string];
    await db.cloudUsageDay.createMany({
      data: [
        { userId: a, day: new Date('2031-08-01'), storageBytes: BigInt(2 * GIB), egressBytes: BigInt(GIB), apiMs: 60_000, workerMs: 0 },
        { userId: a, day: new Date('2031-08-02'), storageBytes: BigInt(2 * GIB), apiMs: 0, workerMs: 120_000 },
        { userId: a, day: new Date('2031-08-03'), apiMs: 0, workerMs: 0 }, // not counted yet: adds nothing
        { userId: b, day: new Date('2031-09-01'), apiMs: 1, workerMs: 1 }, // next month
      ],
    });
    const stats = new PrismaCloudUsageStats(db, { prices: { current: async () => DEFAULT_CLOUD_PRICES }, fxRate: 0.9 });
    const rows = await stats.monthByUser('2031-08');
    expect(rows.map((r) => r.userId)).toEqual([a]);
    const [row] = rows as [NonNullable<(typeof rows)[0]>];
    expect(row).toMatchObject({ storageGibDays: 4, egressGib: 1, apiSeconds: 60, workerSeconds: 120 });
    const usd = (apiMs: number, workerMs: number) => cloudCostUsd({ day: '2031-08-01', storageBytes: 4 * GIB, egressBytes: GIB, apiMs, workerMs }, DEFAULT_CLOUD_PRICES);
    expect(row.storageEur).toBeCloseTo(usd(0, 0).storage * 0.9, 10);
    expect(row.egressEur).toBeCloseTo(usd(0, 0).egress * 0.9, 10);
    expect(row.apiEur).toBeCloseTo(usd(60_000, 0).compute * 0.9, 10);
    expect(row.workerEur).toBeCloseTo(usd(0, 120_000).compute * 0.9, 10);
  });
});
