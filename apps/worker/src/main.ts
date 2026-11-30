import 'reflect-metadata';
import { createPrismaClient } from '@ellie/db';
import { createLogger } from '@ellie/observability';
import { GracefulShutdown } from '@ellie/queue';
import { loadWorkerEnv } from './env';
import { startHealthServer } from './health-server';

/**
 * Composition root for background processing. Module job processors (generation, media,
 * maintenance, outbox relay) are registered here as they are built; each is wrapped so the
 * shutdown coordinator can stop intake and let active jobs finish.
 */
async function main() {
  const env = loadWorkerEnv();
  const logger = createLogger({
    service: 'worker',
    level: env.LOG_LEVEL,
    pretty: env.NODE_ENV === 'development',
  });

  const shutdown = new GracefulShutdown(logger);
  const db = createPrismaClient(env.DATABASE_URL, { poolSize: 5 });
  shutdown.register('database', () => db.$disconnect());

  const server = await startHealthServer(env.PORT, () => !shutdown.isShuttingDown);
  shutdown.register('health-server', () => new Promise((resolve) => server.close(resolve)));

  // Registered last → closed first: stop taking new jobs before connections go away.
  // e.g. shutdown.register('generation-worker', () => generationWorker.close());

  shutdown.listen();
  logger.info({ port: env.PORT }, 'worker started');
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
