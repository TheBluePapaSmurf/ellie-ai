import type { DailyVolumeRow, ModelUsageRow } from '@ellie/mod-generation/contracts';
import type { TemplateConfig } from '@ellie/mod-templates/contracts';
import type { ModelOverviewRow } from '../contracts';

/** Adds names, success rate and estimated provider cost to raw usage rows. */
export function toModelOverview(
  rows: readonly ModelUsageRow[],
  models: ReadonlyMap<string, { displayName: string; costPerImageUsd: number | null }>,
): ModelOverviewRow[] {
  return rows.map((row) => {
    const model = models.get(row.modelKey);
    const finished = row.succeeded + row.failed + row.uncertain;
    const cost = model?.costPerImageUsd ?? null;
    return {
      ...row,
      displayName: model?.displayName ?? row.modelKey,
      successRate: finished > 0 ? row.succeeded / finished : null,
      costPerImageUsd: cost,
      estimatedCostUsd: cost === null ? null : round2((row.succeeded + row.uncertain) * cost),
    };
  });
}

export function sumCost(rows: readonly ModelOverviewRow[]): number | null {
  const known = rows.filter((r) => r.estimatedCostUsd !== null);
  return known.length === 0 ? null : round2(known.reduce((sum, r) => sum + r.estimatedCostUsd!, 0));
}

/**
 * Presets that templates depend on. Disabling one would break generation for that template,
 * so the admin console refuses it.
 */
export function presetsUsedByTemplates(templates: readonly TemplateConfig[]): Map<string, string[]> {
  const used = new Map<string, string[]>();
  const add = (id: string, template: string) => used.set(id, [...(used.get(id) ?? []), template]);
  for (const t of templates) {
    for (const [category, key] of Object.entries(t.defaults)) if (key) add(`${category}/${key}`, t.name);
    for (const [category, keys] of Object.entries(t.variation)) for (const key of keys ?? []) add(`${category}/${key}`, t.name);
    for (const key of t.negativePresets) add(`negative-prompts/${key}`, t.name);
  }
  return used;
}

const DAY_MS = 86_400_000;

/** Start (UTC midnight) of a period of `days` whole days ending today, so the chart has exactly `days` bars. */
export function periodStart(days: number, now: Date): Date {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return new Date(today - (days - 1) * DAY_MS);
}

/** One row per day of the period (UTC, like the SQL grouping); days without items get zeros. */
export function fillDays(rows: readonly DailyVolumeRow[], start: Date, days: number): DailyVolumeRow[] {
  const byDay = new Map(rows.map((r) => [r.day, r]));
  return Array.from({ length: days }, (_, i) => {
    const day = new Date(start.getTime() + i * DAY_MS).toISOString().slice(0, 10);
    return byDay.get(day) ?? { day, succeeded: 0, failed: 0 };
  });
}

const round2 = (n: number) => Math.round(n * 100) / 100;
