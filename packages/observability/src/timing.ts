import type { Logger } from 'pino';

/**
 * Measures an async operation and logs duration + outcome in one structured line.
 * Used around provider calls, storage operations and jobs so latency/error rates are queryable.
 */
export async function timed<T>(
  logger: Logger,
  operation: string,
  fields: Record<string, unknown>,
  fn: () => Promise<T>,
): Promise<T> {
  const start = performance.now();
  try {
    const result = await fn();
    logger.info({ ...fields, operation, durationMs: Math.round(performance.now() - start), outcome: 'ok' }, operation);
    return result;
  } catch (error) {
    logger.warn(
      { ...fields, operation, durationMs: Math.round(performance.now() - start), outcome: 'error', err: error },
      operation,
    );
    throw error;
  }
}
