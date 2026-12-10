/**
 * What the account page shows a custom-plan customer (pure, no React): the four cards, the cost
 * chart per kind and each day's lines with usage and amount. Credit users never get here: their
 * report has no `costs`.
 */
import type { CostKind, UsageCostsDto, UsageDayDto } from '../contracts';
import { COST_KINDS } from '../contracts';

/** Chart colours per kind (dataviz reference slots, the same family as the model colours). */
export const COST_COLORS: Record<CostKind, string> = {
  ai: '#257de0',
  storage: '#00b894',
  egress: '#f2a600',
  compute: '#6a4ce2',
};

const cents = (eur: number): number => Math.round(eur * 100) / 100;

/** A day's amount per kind in €. */
export function dayCosts(day: UsageDayDto): Record<CostKind, number> {
  return {
    ai: day.eur,
    storage: day.cloud?.storageEur ?? 0,
    egress: day.cloud?.egressEur ?? 0,
    compute: day.cloud?.computeEur ?? 0,
  };
}

export const dayTotalEur = (day: UsageDayDto): number => cents(COST_KINDS.reduce((sum, kind) => sum + dayCosts(day)[kind], 0));

/** One bar per day, stacked per kind. */
export const costBars = (days: readonly UsageDayDto[]) => days.map((day) => ({ key: day.day, values: dayCosts(day) }));

export type CostLine =
  | { kind: 'ai'; images: number; inputTokens: number; outputTokens: number; estimated: number; eur: number }
  | { kind: 'storage' | 'egress'; gib: number; eur: number }
  | { kind: 'compute'; minutes: number; eur: number };

/** "AI generation: 88 images, 110,789 tokens, €1.10 · Storage: 0.4 GB, €0.01 · …": kinds with usage or an amount. */
export function dayCostLines(day: UsageDayDto): { lines: CostLine[]; totalEur: number } {
  const lines: CostLine[] = [];
  if (day.images > 0 || day.eur > 0) {
    lines.push({ kind: 'ai', images: day.images, inputTokens: day.inputTokens, outputTokens: day.outputTokens, estimated: day.estimated, eur: day.eur });
  }
  const cloud = day.cloud;
  if (cloud) {
    if (cloud.storageGib > 0 || cloud.storageEur > 0) lines.push({ kind: 'storage', gib: cloud.storageGib, eur: cloud.storageEur });
    if (cloud.egressGib > 0 || cloud.egressEur > 0) lines.push({ kind: 'egress', gib: cloud.egressGib, eur: cloud.egressEur });
    if (cloud.computeMinutes > 0 || cloud.computeEur > 0) lines.push({ kind: 'compute', minutes: cloud.computeMinutes, eur: cloud.computeEur });
  }
  return { lines, totalEur: dayTotalEur(day) };
}

export type CostCard =
  | { key: 'ai'; eur: number; heldEur: number }
  | { key: 'cloud'; eur: number; parts: { kind: 'storage' | 'egress' | 'compute'; eur: number }[] }
  | { key: 'platform'; eur: number | null; days: number; daysInMonth: number }
  | { key: 'total'; eur: number; capEur: number | null; remainingEur: number | null; share: number | null };

/** The four cards on top: AI generation, cloud costs, platform fee, total this month (with cap). */
export function costCards(costs: UsageCostsDto): CostCard[] {
  const used = costs.totalEur + costs.heldEur;
  return [
    { key: 'ai', eur: costs.aiEur, heldEur: costs.heldEur },
    {
      key: 'cloud',
      eur: costs.cloudEur,
      parts: [
        { kind: 'storage', eur: costs.storageEur },
        { kind: 'egress', eur: costs.egressEur },
        { kind: 'compute', eur: costs.computeEur },
      ],
    },
    { key: 'platform', eur: costs.platform?.eur ?? null, days: costs.platform?.days ?? 0, daysInMonth: costs.platform?.daysInMonth ?? 0 },
    {
      key: 'total',
      eur: costs.totalEur,
      capEur: costs.monthlyCapEur,
      remainingEur: costs.remainingEur,
      share: costs.monthlyCapEur ? Math.min(1, used / costs.monthlyCapEur) : null,
    },
  ];
}
