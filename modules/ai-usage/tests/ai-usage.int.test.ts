/**
 * Integration tests (PostgreSQL, `pnpm test:int`): the AI call log prices calls from tokens, falls
 * back to the recent average without tokens, and records a generation attempt once.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { newId } from '@ellie/core';
import { createPrismaClient, type DbClient } from '@ellie/db';
import type { ModelSource, ModelSpec } from '@ellie/mod-models/contracts';
import { PrismaAiCallLog } from '../server/prisma-ai-call-log';
import { PrismaAiCostStats } from '../server/prisma-ai-cost-stats';
import { PrismaCostEstimator } from '../server/prisma-cost-estimator';

const RUN = Boolean(process.env.RUN_DB_TESTS && process.env.DATABASE_URL);

describe.runIf(RUN)('AI call log (PostgreSQL)', () => {
  let db: DbClient;
  const modelKey = `test-model-${newId()}`;
  const model = {
    key: modelKey,
    params: {
      costs: {
        direct: { textInput: 5, imageInput: 8, audioInput: 0, output: 30 },
        batch: { textInput: 2.5, imageInput: 4, audioInput: 0, output: 15 },
        typical: { inputTokens: 2_000, outputTokens: 500 },
      },
    },
  } as unknown as ModelSpec;
  const models: ModelSource = { get: async (key) => (key === modelKey ? model : Promise.reject(new Error('unknown'))), list: async () => [model] };
  const warn = vi.fn();
  let log: PrismaAiCallLog;
  const userId = `test-${newId()}`;
  const image = { userId, kind: 'image' as const, modelKey, aspectRatio: '3:4', quality: 'standard' };

  beforeAll(() => {
    db = createPrismaClient(process.env.DATABASE_URL!, { poolSize: 2 });
    log = new PrismaAiCallLog({ db, models, fxRate: 0.9, logger: { warn } });
  });

  afterAll(async () => {
    await db.aiCall.deleteMany({ where: { modelKey } });
    await db.$disconnect();
  });

  it('prices from tokens, falls back to the 7-day average of like calls, then to the typical call', async () => {
    // No history: the typical call (2,000 × $8 + 500 × $30 per 1M = $0.031), marked as an estimate.
    const first = await log.record({ ...image, outcome: 'succeeded', usage: { outputTokens: 10 } });
    expect(first).toEqual({ costUsd: 0.031, costMicroEur: 27_900, estimated: true });
    expect(warn).toHaveBeenCalledTimes(1);

    // From tokens: 1,000 × $5 + 200 × $8 + 250 × $30 per 1M = $0.0141.
    const priced = await log.record({ ...image, outcome: 'succeeded', usage: { inputTokens: 1_200, inputTextTokens: 1_000, inputImageTokens: 200, outputTokens: 250 } });
    expect(priced).toEqual({ costUsd: 0.0141, costMicroEur: 12_690, estimated: false });
    await log.record({ ...image, outcome: 'succeeded', usage: { inputTokens: 1_000, outputTokens: 100 } }); // $0.011 (all input at the image rate)

    // No tokens now: the average of the two priced calls (estimates never feed the average).
    const fallback = await log.record({ ...image, outcome: 'uncertain' });
    expect(fallback).toMatchObject({ costUsd: 0.01255, estimated: true });
    // Another format has no history of its own: the typical call again.
    expect(await log.record({ ...image, aspectRatio: '9:16', outcome: 'uncertain' })).toMatchObject({ costUsd: 0.031, estimated: true });

    const rows = await db.aiCall.findMany({ where: { modelKey }, orderBy: { createdAt: 'asc' } });
    expect(rows).toHaveLength(5);
    expect(rows[1]).toMatchObject({ inputTokens: 1_200, inputTextTokens: 1_000, inputImageTokens: 200, outputTokens: 250, costMicroUsd: 14_100, fxRate: 0.9, delivery: 'direct' });
  });

  it('uses the batch prices and records a generation attempt only once', async () => {
    const attemptId = newId();
    const call = { ...image, outcome: 'succeeded' as const, delivery: 'batch' as const, attemptId, itemId: newId(), usage: { inputTokens: 1_000, outputTokens: 0 } };
    expect(await log.record(call)).toMatchObject({ costUsd: 0.004, estimated: false });
    expect(await log.record({ ...call, usage: { inputTokens: 9_999, outputTokens: 9_999 } })).toMatchObject({ costUsd: 0.004 });
    expect(await db.aiCall.count({ where: { attemptId } })).toBe(1);
  });

  it('an unknown model is recorded at 0 and logged', async () => {
    const other = `test-gone-${newId()}`;
    expect(await log.record({ userId, kind: 'headline', modelKey: other, outcome: 'succeeded', usage: { inputTokens: 1, outputTokens: 1 } })).toMatchObject({ costUsd: 0, estimated: true });
    await db.aiCall.deleteMany({ where: { modelKey: other } });
  });

  it('sums cost per model for the admin overview', async () => {
    const stats = await new PrismaAiCostStats(db).costByModel(new Date(Date.now() - 60_000));
    const row = stats.find((s) => s.modelKey === modelKey)!;
    expect(row).toMatchObject({ calls: 6, estimatedCalls: 3 });
    expect(row.costUsd).toBeCloseTo(0.031 + 0.0141 + 0.011 + 0.01255 + 0.031 + 0.004, 6);
  });

  it('reads tokens per item and cost per user per UTC day (account usage, admin margin)', async () => {
    const itemId = newId();
    await log.record({ ...image, itemId, attemptId: newId(), outcome: 'succeeded', usage: { inputTokens: 900, outputTokens: 200 } });
    await log.record({ ...image, itemId, attemptId: newId(), outcome: 'uncertain' }); // no tokens: estimated
    const stats = new PrismaAiCostStats(db);
    const calls = await stats.itemCalls([itemId, newId()]);
    expect([...calls.keys()]).toEqual([itemId]);
    expect(calls.get(itemId)).toEqual({ inputTokens: 900, outputTokens: 200, estimated: true });
    expect(await stats.itemCalls([])).toEqual(new Map());

    const today = new Date().toISOString().slice(0, 10);
    const mine = (await stats.costByUserDay(new Date(Date.now() - 60_000))).filter((r) => r.userId === userId);
    const recorded = await db.aiCall.findMany({ where: { userId, modelKey }, select: { costMicroEur: true, estimated: true } });
    expect(mine).toEqual([
      {
        userId,
        day: today,
        calls: recorded.length,
        estimatedCalls: recorded.filter((r) => r.estimated).length,
        costMicroEur: recorded.reduce((sum, r) => sum + r.costMicroEur, 0),
      },
    ]);
    await db.aiCall.deleteMany({ where: { itemId } });
  });

  it('estimates an image up front from recent like images + 20%, else the typical call', async () => {
    const query = { modelKey, delivery: 'direct' as const, aspectRatio: '3:4', quality: 'standard', referenceCount: 1 };
    // Two priced 3:4 images so far: too few to trust, so the typical call ($0.031) + 20%.
    const before = await new PrismaCostEstimator(db, models).estimateImage(query);
    expect(before.basis).toBe('typical');
    expect(before.usd).toBeCloseTo(0.0372, 6);

    // A third priced image (1,000 × $8 + 200 × $30 per 1M = $0.014): the 3:4 average now counts.
    await log.record({ ...image, referenceCount: 1, outcome: 'succeeded', usage: { inputTokens: 1_000, outputTokens: 200 } });
    const after = await new PrismaCostEstimator(db, models).estimateImage(query);
    expect(after.basis).toBe('history');
    expect(after.usd).toBeCloseTo(((0.0141 + 0.011 + 0.014) / 3) * 1.2, 6);

    // A model without token prices can't be estimated (and so can't be used on a custom plan).
    expect(await new PrismaCostEstimator(db, models).estimateImage({ ...query, modelKey: 'unknown-model' })).toEqual({ usd: null, basis: 'none' });
  });
});
