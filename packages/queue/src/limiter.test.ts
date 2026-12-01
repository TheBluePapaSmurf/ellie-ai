import { describe, expect, it } from 'vitest';
import { InMemoryLimiter } from './limiter';

describe('InMemoryLimiter', () => {
  it('hands out at most `limit` leases, frees them on release and on expiry', async () => {
    let now = 0;
    const limiter = new InMemoryLimiter(() => now);
    const a = await limiter.acquire('k', 2, 1000);
    const b = await limiter.acquire('k', 2, 1000);
    expect(a && b).toBeTruthy();
    expect(await limiter.acquire('k', 2, 1000)).toBeNull();
    await limiter.release('k', a!);
    expect(await limiter.acquire('k', 2, 1000)).not.toBeNull();
    now = 2000; // all expired
    expect(await limiter.acquire('k', 2, 1000)).not.toBeNull();
    expect(await limiter.acquire('k', 2, 1000)).not.toBeNull();
  });

  it('allows `limit` hits per window and reports the wait time', async () => {
    let now = 0;
    const limiter = new InMemoryLimiter(() => now);
    expect(await limiter.hit('w', 2, 60_000)).toBe(0);
    expect(await limiter.hit('w', 2, 60_000)).toBe(0);
    now = 15_000;
    expect(await limiter.hit('w', 2, 60_000)).toBe(45_000);
    now = 60_000;
    expect(await limiter.hit('w', 2, 60_000)).toBe(0);
  });
});
