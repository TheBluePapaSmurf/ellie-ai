import { NotFoundError } from '@ellie/core';
import type { DbClient } from '@ellie/db';
import { ModelSpec, type ModelCapability } from '../contracts';

/**
 * Read side of the registry. All models are loaded in ONE query and kept in memory, so resolving a
 * model during generation never hits the database. The cache refreshes itself after `ttlMs`;
 * admin changes call `invalidate()` (cross-instance invalidation via Redis arrives with the admin module).
 */
export class ModelRegistry {
  private cache: { at: number; byKey: Map<string, ModelSpec> } | null = null;
  private loading: Promise<Map<string, ModelSpec>> | null = null;

  constructor(
    private readonly db: DbClient,
    private readonly ttlMs = 60_000,
    private readonly now: () => number = Date.now,
  ) {}

  async list(options: { capability?: ModelCapability; includeDisabled?: boolean } = {}): Promise<ModelSpec[]> {
    const models = [...(await this.all()).values()];
    return models
      .filter((m) => (options.includeDisabled ? true : m.enabled))
      .filter((m) => (options.capability ? m.capabilities.includes(options.capability) : true))
      .sort((a, b) => a.sortOrder - b.sortOrder);
  }

  async get(key: string): Promise<ModelSpec> {
    const model = (await this.all()).get(key);
    if (!model) throw new NotFoundError('Model', key);
    return model;
  }

  invalidate(): void {
    this.cache = null;
  }

  private async all(): Promise<Map<string, ModelSpec>> {
    if (this.cache && this.now() - this.cache.at < this.ttlMs) return this.cache.byKey;
    // Concurrent callers share one in-flight load instead of each querying.
    this.loading ??= this.load().finally(() => {
      this.loading = null;
    });
    return this.loading;
  }

  private async load(): Promise<Map<string, ModelSpec>> {
    const rows = await this.db.aiModel.findMany();
    const byKey = new Map<string, ModelSpec>();
    for (const row of rows) {
      // Validate rows on the way in: a malformed admin edit must not reach a provider call.
      const parsed = ModelSpec.safeParse({ ...row, params: row.params ?? {} });
      if (parsed.success) byKey.set(parsed.data.key, parsed.data);
    }
    this.cache = { at: this.now(), byKey };
    return byKey;
  }
}
