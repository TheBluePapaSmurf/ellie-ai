import { describe, expect, it, vi } from 'vitest';
import { InMemoryCache } from '@ellie/core';
import { CachedUrlSigner } from './cached-url-signer';
import { InMemoryStorage } from './in-memory-storage';

describe('CachedUrlSigner', () => {
  it('signs each key once, keeps order and duplicates, serves repeats from cache', async () => {
    const storage = new InMemoryStorage();
    const sign = vi.spyOn(storage, 'createDownloadUrl');
    const signer = new CachedUrlSigner(storage, new InMemoryCache());

    expect(await signer.urlsFor(['a', 'b', 'a'])).toEqual(['memory://a', 'memory://b', 'memory://a']);
    expect(sign).toHaveBeenCalledTimes(2);

    await signer.urlsFor(['b', 'a']);
    expect(sign).toHaveBeenCalledTimes(2);

    await signer.forget(['a']);
    await signer.urlsFor(['a']);
    expect(sign).toHaveBeenCalledTimes(3);
  });
});
