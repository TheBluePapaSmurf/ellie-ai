import { randomUUID } from 'node:crypto';
import type { Redis } from 'ioredis';

/**
 * Limits shared by every worker/API instance:
 * - leases: at most N concurrent holders of a key (per model, per user). Leases expire on their
 *   own, so a crashed worker can never block a slot forever.
 * - windows: at most N hits per time window (requests per minute per model, API calls per user).
 */
export interface Limiter {
  /** Returns a lease id, or null when `limit` holders already exist. */
  acquire(key: string, limit: number, ttlMs: number): Promise<string | null>;
  release(key: string, leaseId: string): Promise<void>;
  /** Counts a hit. Returns 0 when allowed, otherwise ms until the window resets (hit not counted). */
  hit(key: string, limit: number, windowMs: number): Promise<number>;
}

const ACQUIRE = `
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', ARGV[1])
if redis.call('ZCARD', KEYS[1]) < tonumber(ARGV[2]) then
  redis.call('ZADD', KEYS[1], ARGV[3], ARGV[4])
  redis.call('PEXPIRE', KEYS[1], ARGV[5])
  return 1
end
return 0`;

const HIT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[2]) end
if count > tonumber(ARGV[1]) then
  redis.call('DECR', KEYS[1])
  local ttl = redis.call('PTTL', KEYS[1])
  if ttl < 1 then ttl = 1 end
  return ttl
end
return 0`;

export class RedisLimiter implements Limiter {
  constructor(private readonly redis: Redis) {}

  async acquire(key: string, limit: number, ttlMs: number): Promise<string | null> {
    const now = Date.now();
    const lease = randomUUID();
    const ok = (await this.redis.eval(ACQUIRE, 1, key, now, limit, now + ttlMs, lease, ttlMs)) as number;
    return ok === 1 ? lease : null;
  }

  async release(key: string, leaseId: string): Promise<void> {
    await this.redis.zrem(key, leaseId);
  }

  async hit(key: string, limit: number, windowMs: number): Promise<number> {
    return (await this.redis.eval(HIT, 1, key, limit, windowMs)) as number;
  }
}

/** Same semantics in memory: for tests and single-process tools. */
export class InMemoryLimiter implements Limiter {
  private readonly leases = new Map<string, Map<string, number>>();
  private readonly windows = new Map<string, { count: number; resetAt: number }>();

  constructor(private readonly now: () => number = Date.now) {}

  async acquire(key: string, limit: number, ttlMs: number): Promise<string | null> {
    const now = this.now();
    const held = this.leases.get(key) ?? new Map<string, number>();
    for (const [id, expiresAt] of held) if (expiresAt <= now) held.delete(id);
    if (held.size >= limit) return null;
    const lease = randomUUID();
    held.set(lease, now + ttlMs);
    this.leases.set(key, held);
    return lease;
  }

  async release(key: string, leaseId: string): Promise<void> {
    this.leases.get(key)?.delete(leaseId);
  }

  async hit(key: string, limit: number, windowMs: number): Promise<number> {
    const now = this.now();
    const window = this.windows.get(key);
    if (!window || window.resetAt <= now) {
      this.windows.set(key, { count: 1, resetAt: now + windowMs });
      return 0;
    }
    if (window.count >= limit) return window.resetAt - now;
    window.count += 1;
    return 0;
  }
}
