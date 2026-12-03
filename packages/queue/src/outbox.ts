import type { Queue } from 'bullmq';
import { newId } from '@ellie/core';
import type { DbClient, TxClient } from '@ellie/db';

export interface OutboxMessage {
  /** Routing key; the relay maps it to a queue. */
  topic: string;
  /** Becomes the BullMQ jobId: publishing the same message twice creates one job. */
  dedupeKey: string;
  payload: Record<string, unknown>;
  availableAt?: Date;
}

/**
 * Writes messages in the SAME transaction as the business change. If the transaction commits, the
 * message will reach the queue (via the relay) even if Redis or the process fails right now.
 */
export async function writeOutbox(tx: TxClient, messages: OutboxMessage[]): Promise<void> {
  if (messages.length === 0) return;
  for (const m of messages) assertValidDedupeKey(m.dedupeKey);
  await tx.outboxEvent.createMany({
    data: messages.map((m) => ({
      id: newId(),
      topic: m.topic,
      dedupeKey: m.dedupeKey,
      payload: m.payload as object,
      availableAt: m.availableAt ?? new Date(),
    })),
    skipDuplicates: true,
  });
}

/** BullMQ rejects custom job ids containing ':' (and plain integers); fail in the request, not in the relay. */
export function assertValidDedupeKey(key: string): void {
  if (!key || key.includes(':') || /^\d+$/.test(key)) throw new Error(`Invalid outbox dedupe key "${key}": use letters, digits and dashes`);
}

export interface OutboxRelayLogger {
  info(obj: object, msg?: string): void;
  warn(obj: object, msg?: string): void;
  error(obj: object, msg?: string): void;
}

interface OutboxRow {
  id: string;
  topic: string;
  dedupe_key: string;
  payload: Record<string, unknown>;
}

/**
 * Moves committed outbox rows into BullMQ. Several relays may run (one per worker instance):
 * `FOR UPDATE SKIP LOCKED` hands each row to exactly one of them.
 */
export class OutboxRelay {
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<void> | null = null;
  private stopped = false;

  constructor(
    private readonly db: DbClient,
    private readonly queues: ReadonlyMap<string, Queue>,
    private readonly logger: OutboxRelayLogger,
    private readonly options: { intervalMs?: number; batchSize?: number } = {},
  ) {}

  start(): void {
    const tick = async () => {
      if (this.stopped) return;
      this.running = this.drain().then(
        () => undefined,
        (error: unknown) => this.logger.error({ err: error }, 'outbox relay failed'),
      );
      await this.running;
      if (!this.stopped) this.timer = setTimeout(tick, this.options.intervalMs ?? 500);
    };
    void tick();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    await this.running;
  }

  /** Publishes until the backlog is empty. Returns the number of published messages. */
  async drain(): Promise<number> {
    let total = 0;
    for (;;) {
      const { seen, published } = await this.publishBatch();
      total += published;
      // A full batch may have been all deferred messages: keep going until a batch isn't full.
      if (seen < (this.options.batchSize ?? 100)) return total;
    }
  }

  private async publishBatch(): Promise<{ seen: number; published: number }> {
    const batchSize = this.options.batchSize ?? 100;
    return this.db.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<OutboxRow[]>`
        SELECT id, topic, dedupe_key, payload FROM outbox_events
        WHERE published_at IS NULL AND available_at <= now()
        ORDER BY created_at
        LIMIT ${batchSize}
        FOR UPDATE SKIP LOCKED`;
      if (rows.length === 0) return { seen: 0, published: 0 };

      const published: string[] = [];
      for (const row of rows) {
        const queue = this.queues.get(row.topic);
        if (!queue) {
          this.logger.warn({ topic: row.topic, id: row.id }, 'outbox topic has no queue');
          // Back off like a failed publish, so an unroutable message never starves the newer ones.
          await tx.$executeRaw`
            UPDATE outbox_events
            SET attempts = attempts + 1, last_error = 'no queue for topic',
                available_at = now() + make_interval(secs => power(2, least(attempts, 8)))
            WHERE id = ${row.id}::uuid`;
          continue;
        }
        try {
          await queue.add(row.topic, row.payload, { jobId: row.dedupe_key });
          published.push(row.id);
        } catch (error) {
          // One bad message must never block the rest: record it and retry later with backoff.
          const message = error instanceof Error ? error.message : String(error);
          this.logger.error({ err: error, id: row.id, topic: row.topic }, 'outbox message could not be published');
          await tx.$executeRaw`
            UPDATE outbox_events
            SET attempts = attempts + 1, last_error = ${message.slice(0, 500)},
                available_at = now() + make_interval(secs => power(2, least(attempts, 8)))
            WHERE id = ${row.id}::uuid`;
        }
      }
      if (published.length > 0) {
        await tx.$executeRaw`UPDATE outbox_events SET published_at = now() WHERE id = ANY(${published}::uuid[])`;
      }
      return { seen: rows.length, published: published.length };
    });
  }
}
