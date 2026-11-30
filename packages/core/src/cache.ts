/**
 * Minimal key/value cache port (string values). Batch operations first, because the main use —
 * signed URLs for a page of images — must cost one round trip, not one per image.
 */
export interface CachePort {
  getMany(keys: readonly string[]): Promise<(string | null)[]>;
  setMany(entries: ReadonlyArray<readonly [key: string, value: string]>, ttlSeconds: number): Promise<void>;
  delete(keys: readonly string[]): Promise<void>;
}

/** Test/local double. */
export class InMemoryCache implements CachePort {
  private readonly store = new Map<string, { value: string; expiresAt: number }>();

  async getMany(keys: readonly string[]): Promise<(string | null)[]> {
    const now = Date.now();
    return keys.map((key) => {
      const entry = this.store.get(key);
      return entry && entry.expiresAt > now ? entry.value : null;
    });
  }

  async setMany(entries: ReadonlyArray<readonly [string, string]>, ttlSeconds: number): Promise<void> {
    const expiresAt = Date.now() + ttlSeconds * 1000;
    for (const [key, value] of entries) this.store.set(key, { value, expiresAt });
  }

  async delete(keys: readonly string[]): Promise<void> {
    for (const key of keys) this.store.delete(key);
  }
}
