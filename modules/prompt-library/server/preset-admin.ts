import { NotFoundError, ValidationError, newId } from '@ellie/core';
import type { DbClient } from '@ellie/db';
import { PromptPreset, type AdminPresetDto, type PresetAdmin, type PresetCategory, type SavePresetInput } from '../contracts';
import type { PromptLibrary } from './prompt-library';

/** Preset editing. Never updates a row: every save inserts version N+1. */
export class PrismaPresetAdmin implements PresetAdmin {
  constructor(
    private readonly db: DbClient,
    private readonly library: PromptLibrary,
    private readonly onChanged: () => Promise<void>,
  ) {}

  async list(): Promise<AdminPresetDto[]> {
    const rows = await this.db.promptPreset.findMany({ orderBy: [{ category: 'asc' }, { key: 'asc' }, { version: 'desc' }] });
    const versions = new Map<string, number>();
    const latest = new Map<string, AdminPresetDto>();
    for (const row of rows) {
      const id = `${row.category}/${row.key}`;
      versions.set(id, (versions.get(id) ?? 0) + 1);
      if (!latest.has(id)) {
        const parsed = PromptPreset.safeParse(row);
        if (parsed.success) latest.set(id, { ...parsed.data, versions: 0 });
      }
    }
    return [...latest.entries()]
      .map(([id, preset]) => ({ ...preset, versions: versions.get(id)! }))
      .sort((a, b) => a.category.localeCompare(b.category) || a.sortOrder - b.sortOrder);
  }

  async saveVersion(category: PresetCategory, key: string, input: SavePresetInput): Promise<AdminPresetDto> {
    const current = await this.db.promptPreset.findFirst({ where: { category, key }, orderBy: { version: 'desc' } });
    if (!current) throw new NotFoundError('Preset', `${category}/${key}`);
    if (category === 'negative-prompts' ? !input.negativeFragment?.trim() : !input.promptFragment.trim()) {
      throw new ValidationError(category === 'negative-prompts' ? 'A negative prompt needs negative text' : 'A preset needs prompt text');
    }
    await this.db.promptPreset.create({
      data: {
        id: newId(),
        category,
        key,
        version: current.version + 1,
        label: input.label,
        description: input.description ?? current.description,
        promptFragment: input.promptFragment,
        negativeFragment: input.negativeFragment ?? null,
        modelOverrides: (input.modelOverrides ?? current.modelOverrides) as object,
        data: current.data as object,
        tags: current.tags,
        enabled: input.enabled,
        sortOrder: current.sortOrder,
        previewImageKey: current.previewImageKey,
      },
    });
    this.library.invalidate();
    await this.onChanged();
    const saved = (await this.list()).find((p) => p.category === category && p.key === key);
    return saved!;
  }
}
