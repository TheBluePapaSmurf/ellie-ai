import type { Redis } from 'ioredis';
import type { Logger } from '@ellie/observability';
import type { CloudMeter, CloudService } from '../contracts';
import { computeField, utcDay } from '../domain/usage';

/** Redis hash per UTC day with "<service>|<userId>" → milliseconds, drained by the collector. */
export const computeKey = (day: string): string => `cloud-usage:compute:${day}`;
/** Days kept in Redis if the collector never runs (it normally drains them within the hour). */
const KEY_TTL_SECONDS = 14 * 86_400;

/**
 * Buffers compute time in memory and adds it to Redis every few seconds in one pipeline, so a
 * request or job costs a map update, not a round trip. Losing a few seconds of buffer on a hard
 * crash is acceptable: this is metering, not billing of record.
 */
export class RedisCloudMeter implements CloudMeter {
  private buffer = new Map<string, Map<string, number>>();
  private readonly timer: NodeJS.Timeout;

  constructor(
    private readonly redis: Redis,
    private readonly logger?: Pick<Logger, 'warn'>,
    flushEveryMs = 10_000,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.timer = setInterval(() => void this.flush(), flushEveryMs);
    this.timer.unref();
  }

  addCompute(service: CloudService, userId: string, ms: number): void {
    if (!(ms > 0) || !userId) return;
    const day = utcDay(this.now());
    let fields = this.buffer.get(day);
    if (!fields) this.buffer.set(day, (fields = new Map()));
    const field = computeField(service, userId);
    fields.set(field, (fields.get(field) ?? 0) + ms);
  }

  async flush(): Promise<void> {
    if (this.buffer.size === 0) return;
    const pending = this.buffer;
    this.buffer = new Map();
    const pipeline = this.redis.pipeline();
    for (const [day, fields] of pending) {
      for (const [field, ms] of fields) pipeline.hincrby(computeKey(day), field, Math.round(ms));
      pipeline.expire(computeKey(day), KEY_TTL_SECONDS);
    }
    try {
      await pipeline.exec();
    } catch (error) {
      this.logger?.warn({ err: error }, 'cloud usage: compute time not recorded');
    }
  }

  async close(): Promise<void> {
    clearInterval(this.timer);
    await this.flush();
  }
}
