import { NotFoundError, ValidationError } from '@ellie/core';
import type { DbClient } from '@ellie/db';
import { ModelSpec, costPerImageUsd, type AdminModelDto, type UpdateModelInput } from '../contracts';
import type { ModelRegistry } from './model-registry';

/** Admin edits of the registry. Every change is validated as a complete ModelSpec before saving. */
export class ModelAdmin {
  constructor(
    private readonly db: DbClient,
    private readonly registry: ModelRegistry,
    /** Tells every instance to drop its cached registry. */
    private readonly onChanged: () => Promise<void>,
  ) {}

  async list(): Promise<AdminModelDto[]> {
    const models = await this.registry.list({ includeDisabled: true });
    return models.map((m) => ({ ...m, costPerImageUsd: costPerImageUsd(m) }));
  }

  async update(key: string, input: UpdateModelInput): Promise<AdminModelDto> {
    const current = await this.db.aiModel.findUnique({ where: { key } });
    if (!current) throw new NotFoundError('Model', key);
    const { costPerImageUsd: cost, ...fields } = input;
    const params = { ...(current.params as Record<string, unknown>) };
    if (cost !== undefined) {
      if (cost === null) delete params.costPerImageUsd;
      else params.costPerImageUsd = cost;
    }
    const next = ModelSpec.safeParse({ ...current, ...fields, params });
    if (!next.success) throw new ValidationError(next.error.issues[0]?.message ?? 'Invalid model settings');
    if (new Set(next.data.qualityOptions.map((q) => q.key)).size !== next.data.qualityOptions.length) {
      throw new ValidationError('Quality keys must be unique');
    }

    await this.db.aiModel.update({
      where: { key },
      data: {
        displayName: next.data.displayName,
        description: next.data.description,
        enabled: next.data.enabled,
        sortOrder: next.data.sortOrder,
        qualityOptions: next.data.qualityOptions,
        rateLimitRpm: next.data.rateLimitRpm,
        maxConcurrency: next.data.maxConcurrency,
        timeoutMs: next.data.timeoutMs,
        badge: next.data.badge,
        params: params as object,
      },
    });
    this.registry.invalidate();
    await this.onChanged();
    const updated = await this.registry.get(key);
    return { ...updated, costPerImageUsd: costPerImageUsd(updated) };
  }
}
