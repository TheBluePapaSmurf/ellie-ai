import type { Redis } from 'ioredis';
import { generationChannel, type GenerationEvent } from '../contracts';

/** Worker side: announces state changes. The database already holds the state; this only notifies. */
export class GenerationEventPublisher {
  constructor(private readonly redis: Redis) {}

  async publish(userId: string, event: GenerationEvent): Promise<void> {
    // Notifications are best-effort: clients re-read the DB on (re)connect, so a lost message is harmless.
    await this.redis.publish(generationChannel(userId), JSON.stringify(event)).catch(() => undefined);
  }
}

type Listener = (event: GenerationEvent) => void;

/**
 * API side: ONE Redis subscription per process (pattern), fanned out in memory to the open SSE
 * connections of each user — not one Redis connection per browser tab.
 */
export class GenerationEventHub {
  private readonly listeners = new Map<string, Set<Listener>>();
  private started = false;

  constructor(private readonly subscriber: Redis) {}

  private async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    await this.subscriber.psubscribe(generationChannel('*'));
    this.subscriber.on('pmessage', (_pattern: string, channel: string, message: string) => {
      const userId = channel.slice(generationChannel('').length);
      const set = this.listeners.get(userId);
      if (!set || set.size === 0) return;
      let event: GenerationEvent;
      try {
        event = JSON.parse(message) as GenerationEvent;
      } catch {
        return;
      }
      for (const listener of set) listener(event);
    });
  }

  async subscribe(userId: string, listener: Listener): Promise<() => void> {
    await this.start();
    const set = this.listeners.get(userId) ?? new Set<Listener>();
    set.add(listener);
    this.listeners.set(userId, set);
    return () => {
      set.delete(listener);
      if (set.size === 0) this.listeners.delete(userId);
    };
  }

  async close(): Promise<void> {
    this.listeners.clear();
    await this.subscriber.quit().catch(() => undefined);
  }
}
