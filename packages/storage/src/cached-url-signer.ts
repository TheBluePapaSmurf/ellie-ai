import type { CachePort } from '@ellie/core';
import type { StoragePort } from './storage-port';

/**
 * Signed download URLs with a shared cache. Signing on Cloud Run is a remote IAM call, so a grid
 * of 30 images must not sign 30 times per request. URLs live 60 min and are cached for 50 min,
 * so a cached URL always has at least 10 minutes of validity left.
 */
export class CachedUrlSigner {
  constructor(
    private readonly storage: StoragePort,
    private readonly cache: CachePort,
    private readonly urlTtlSeconds = 3600,
    private readonly cacheTtlSeconds = 3000,
  ) {}

  /** Returns a URL per key, in the same order. One cache round trip; signs only the misses. */
  async urlsFor(keys: readonly string[]): Promise<string[]> {
    if (keys.length === 0) return [];
    const unique = [...new Set(keys)];
    const cached = await this.cache.getMany(unique.map(cacheKey));
    const resolved = new Map<string, string>();
    const misses: string[] = [];
    unique.forEach((key, i) => {
      const hit = cached[i];
      if (hit) resolved.set(key, hit);
      else misses.push(key);
    });

    if (misses.length > 0) {
      const signed = await Promise.all(
        misses.map((key) => this.storage.createDownloadUrl(key, { expiresInSeconds: this.urlTtlSeconds })),
      );
      const entries = misses.map((key, i) => [cacheKey(key), signed[i]!.url] as const);
      misses.forEach((key, i) => resolved.set(key, signed[i]!.url));
      await this.cache.setMany(entries, this.cacheTtlSeconds);
    }
    return keys.map((key) => resolved.get(key)!);
  }

  async urlFor(key: string): Promise<string> {
    const [url] = await this.urlsFor([key]);
    return url!;
  }

  /** Call after deleting/overwriting objects so stale URLs are not served. */
  async forget(keys: readonly string[]): Promise<void> {
    if (keys.length > 0) await this.cache.delete(keys.map(cacheKey));
  }
}

const cacheKey = (storageKey: string) => `surl:${storageKey}`;
