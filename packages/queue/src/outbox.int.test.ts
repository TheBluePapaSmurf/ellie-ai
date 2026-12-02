/** Integration test (PostgreSQL, `pnpm test:int`): the relay with a fake queue. */
import type { Queue } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newId } from '@ellie/core';
import { createPrismaClient, type DbClient } from '@ellie/db';
import { OutboxRelay, writeOutbox } from './outbox';

const RUN = Boolean(process.env.RUN_DB_TESTS && process.env.DATABASE_URL);
const silent = { info: () => {}, warn: () => {}, error: () => {} };

describe.runIf(RUN)('outbox relay (PostgreSQL)', () => {
  let db: DbClient;
  const topic = `test-${newId()}`;

  beforeAll(() => {
    db = createPrismaClient(process.env.DATABASE_URL!, { poolSize: 2 });
  });

  afterAll(async () => {
    await db.outboxEvent.deleteMany({ where: { topic } });
    await db.$disconnect();
  });

  it('rejects dedupe keys the queue would refuse', async () => {
    await expect(db.$transaction((tx) => writeOutbox(tx, [{ topic, dedupeKey: 'purge:1', payload: {} }]))).rejects.toThrow(/dedupe key/);
  });

  it('publishes the other messages when one cannot be published, and retries that one later', async () => {
    const bad = `bad-${newId()}`;
    const good = `good-${newId()}`;
    await db.$transaction((tx) =>
      writeOutbox(tx, [
        { topic, dedupeKey: bad, payload: {} },
        { topic, dedupeKey: good, payload: {} },
      ]),
    );
    const added: string[] = [];
    const queue = {
      add: async (_name: string, _data: unknown, opts: { jobId: string }) => {
        if (opts.jobId === bad) throw new Error('queue refused the job');
        added.push(opts.jobId);
      },
    } as unknown as Queue;

    await new OutboxRelay(db, new Map([[topic, queue]]), silent).drain();

    expect(added).toEqual([good]);
    const rows = await db.outboxEvent.findMany({ where: { topic } });
    const failed = rows.find((r) => r.dedupeKey === bad)!;
    expect(rows.find((r) => r.dedupeKey === good)!.publishedAt).not.toBeNull();
    expect(failed).toMatchObject({ publishedAt: null, attempts: 1, lastError: 'queue refused the job' });
    expect(failed.availableAt.getTime()).toBeGreaterThan(Date.now());
  });
});
