import { newId } from '@ellie/core';
import type { DbClient } from '@ellie/db';
import { PromptPreset, type PresetCategory } from '../contracts';
import { loadSeedPresets } from './seed-data';

/**
 * Read side of the prompt library: the latest enabled version of every preset, loaded in one
 * query and kept in memory (≈100 small rows). Prompt building never touches the database.
 */
export class PromptLibrary {
  private cache: { at: number; presets: PromptPreset[] } | null = null;
  private loading: Promise<PromptPreset[]> | null = null;

  constructor(
    private readonly db: DbClient,
    private readonly ttlMs = 60_000,
  ) {}

  async all(): Promise<PromptPreset[]> {
    if (this.cache && Date.now() - this.cache.at < this.ttlMs) return this.cache.presets;
    this.loading ??= this.load().finally(() => {
      this.loading = null;
    });
    return this.loading;
  }

  async byCategory(category: PresetCategory): Promise<PromptPreset[]> {
    return (await this.all()).filter((p) => p.category === category);
  }

  invalidate(): void {
    this.cache = null;
  }

  private async load(): Promise<PromptPreset[]> {
    const rows = await this.db.promptPreset.findMany({
      orderBy: [{ category: 'asc' }, { key: 'asc' }, { version: 'desc' }],
    });
    // The NEWEST version decides; if that version is disabled, the preset is off (no fallback to
    // an older version, which would silently resurrect text an admin replaced).
    const latest = new Map<string, PromptPreset>();
    for (const row of rows) {
      const id = `${row.category}/${row.key}`;
      if (latest.has(id)) continue;
      const parsed = PromptPreset.safeParse(row);
      if (parsed.success) latest.set(id, parsed.data);
    }
    const presets = [...latest.values()]
      .filter((p) => p.enabled)
      .sort((a, b) => a.category.localeCompare(b.category) || a.sortOrder - b.sortOrder);
    this.cache = { at: Date.now(), presets };
    return presets;
  }
}

/**
 * Inserts preset versions that don't exist yet (category + key + version). Changing a preset means
 * bumping its version in the seed file; older versions stay for reproducibility.
 */
export async function seedPromptPresets(db: DbClient): Promise<{ created: number; total: number }> {
  const presets = loadSeedPresets();
  const { count } = await db.promptPreset.createMany({
    data: presets.map((p) => ({
      id: newId(),
      category: p.category,
      key: p.key,
      version: p.version,
      label: p.label,
      description: p.description,
      promptFragment: p.promptFragment,
      negativeFragment: p.negativeFragment,
      modelOverrides: p.modelOverrides,
      data: p.data as object,
      tags: p.tags,
      enabled: p.enabled,
      sortOrder: p.sortOrder,
    })),
    skipDuplicates: true,
  });
  return { created: count, total: presets.length };
}
