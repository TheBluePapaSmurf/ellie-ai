import type { Redis } from 'ioredis';

/**
 * Tells every API/worker instance that cached reference data changed (models, presets, plans).
 * Each process keeps such data in memory; an admin edit publishes a topic and all instances
 * drop their cache immediately instead of waiting for the TTL.
 */
export interface InvalidationBus {
  publish(topic: string): Promise<void>;
  subscribe(topic: string, handler: () => void): Promise<() => void>;
}

const channel = (topic: string) => `ellie:invalidate:${topic}`;

export class RedisInvalidationBus implements InvalidationBus {
  private readonly handlers = new Map<string, Set<() => void>>();
  private listening = false;

  /** `subscriber` must be a dedicated connection (Redis subscriber mode blocks other commands). */
  constructor(
    private readonly publisher: Redis,
    private readonly subscriber: Redis,
  ) {}

  async publish(topic: string): Promise<void> {
    await this.publisher.publish(channel(topic), String(Date.now()));
  }

  async subscribe(topic: string, handler: () => void): Promise<() => void> {
    if (!this.listening) {
      this.listening = true;
      this.subscriber.on('message', (ch: string) => {
        for (const [t, set] of this.handlers) if (channel(t) === ch) for (const h of set) h();
      });
    }
    let set = this.handlers.get(topic);
    if (!set) {
      set = new Set();
      this.handlers.set(topic, set);
      await this.subscriber.subscribe(channel(topic));
    }
    set.add(handler);
    return () => set.delete(handler);
  }

  async close(): Promise<void> {
    this.handlers.clear();
    await this.subscriber.quit().catch(() => undefined);
  }
}

/** Single-process implementation for tests. */
export class InMemoryInvalidationBus implements InvalidationBus {
  private readonly handlers = new Map<string, Set<() => void>>();

  async publish(topic: string): Promise<void> {
    for (const handler of this.handlers.get(topic) ?? []) handler();
  }

  async subscribe(topic: string, handler: () => void): Promise<() => void> {
    const set = this.handlers.get(topic) ?? new Set();
    set.add(handler);
    this.handlers.set(topic, set);
    return () => set.delete(handler);
  }
}

/** Topics in one place. */
export const InvalidationTopic = {
  Models: 'models',
  Presets: 'presets',
} as const;
