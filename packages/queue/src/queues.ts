import {
  Queue,
  Worker,
  type ConnectionOptions,
  type JobsOptions,
  type Processor,
  type WorkerOptions,
} from 'bullmq';

/** All queue names live here — one place to see every asynchronous workload. */
export const QueueName = {
  /** One job per GenerationItem (single and bulk share the same pipeline). */
  Generation: 'generation',
  /** Thumbnails, overlay renders, zip exports. */
  Media: 'media',
  /** Periodic housekeeping: stale reservations, stuck items, outbox backlog, the Daily Drops tick. */
  Maintenance: 'maintenance',
  /** One job per Daily Drop (planning, job requests, captions). */
  Daily: 'daily',
  /** Product library background work: the TikTok Shop import (one job per import run). */
  Products: 'products',
  /** Bulk post batches: posts planned one after the other (text model), then created as jobs. */
  Posts: 'posts',
} as const;
export type QueueName = (typeof QueueName)[keyof typeof QueueName];

/**
 * Default policy: bounded retries with exponential backoff, and automatic cleanup so Redis memory
 * stays flat. The database — not Redis — is the source of truth for job history.
 */
export const DEFAULT_JOB_OPTIONS: JobsOptions = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 5_000 },
  removeOnComplete: { age: 24 * 3600, count: 1_000 },
  removeOnFail: { age: 7 * 24 * 3600 },
};

export function createQueue<T = unknown>(name: QueueName, connection: ConnectionOptions): Queue<T> {
  return new Queue<T>(name, { connection, defaultJobOptions: DEFAULT_JOB_OPTIONS });
}

export function createWorker<T = unknown, R = unknown>(
  name: QueueName,
  processor: Processor<T, R>,
  options: Omit<WorkerOptions, 'connection'> & { connection: ConnectionOptions },
): Worker<T, R> {
  return new Worker<T, R>(name, processor, {
    concurrency: 5,
    // Jobs whose worker died are picked up again after the lock expires.
    lockDuration: 60_000,
    ...options,
  });
}
