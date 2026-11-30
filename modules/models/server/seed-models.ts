import { newId } from '@ellie/core';
import type { DbClient } from '@ellie/db';
import { z } from 'zod';
import { ModelSpec } from '../contracts';
import seed from '../seed/models.json';

export const SeedModels = z.array(ModelSpec.extend({ description: z.string().nullable().default(null) }));

/**
 * Inserts registry rows that don't exist yet. Existing rows are left alone, so prices, limits and
 * enabled flags changed in admin are never overwritten by a re-seed.
 */
export async function seedModels(db: DbClient): Promise<{ created: number; existing: number }> {
  const models = SeedModels.parse(seed);
  const { count } = await db.aiModel.createMany({
    data: models.map((m) => ({ ...m, id: newId(), params: m.params as object })),
    skipDuplicates: true,
  });
  return { created: count, existing: models.length - count };
}

/** Validated seed models (for tests and tooling). */
export function loadSeedModels() {
  return SeedModels.parse(seed);
}
