import type { UsageLine } from '../contracts';

/** Sums usage lines per model (stable order: most expensive first). */
export function mergeLines(lines: readonly UsageLine[]): UsageLine[] {
  const byModel = new Map<string, UsageLine>();
  for (const line of lines) {
    const current = byModel.get(line.modelKey) ?? { modelKey: line.modelKey, images: 0, totalMicros: 0 };
    byModel.set(line.modelKey, { ...current, images: current.images + line.images, totalMicros: current.totalMicros + line.totalMicros });
  }
  return [...byModel.values()].sort((a, b) => b.totalMicros - a.totalMicros || a.modelKey.localeCompare(b.modelKey));
}

export const linesTotalMicros = (lines: readonly UsageLine[]): number => lines.reduce((sum, line) => sum + line.totalMicros, 0);
