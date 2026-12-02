import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { mountAuthHandler } from '@ellie/mod-auth/api';
import { createLogger } from '@ellie/observability';
import { AppErrorFilter, NestPinoLogger } from '@ellie/nest-kit';
import { AppModule } from './app.module';
import { loadApiEnv } from './env';

async function bootstrap() {
  const env = loadApiEnv();
  const logger = createLogger({
    service: 'api',
    level: env.LOG_LEVEL,
    pretty: env.NODE_ENV === 'development',
  });

  const app = await NestFactory.create<NestExpressApplication>(AppModule.register(env, logger), {
    logger: new NestPinoLogger(logger),
    bufferLogs: true,
    // Body parsing is registered manually below, AFTER the auth handler (it needs the raw body).
    bodyParser: false,
    // Keep the raw request body available (req.rawBody) for Stripe webhook signature checks.
    rawBody: true,
  });
  mountAuthHandler(app);
  app.useBodyParser('json', { limit: '1mb' });
  app.useBodyParser('urlencoded', { extended: true, limit: '1mb' });
  // Voice prompts (POST /api/generations/transcriptions): short clips, kept in memory, never stored.
  app.useBodyParser('raw', { type: 'audio/*', limit: '4mb' });

  app.setGlobalPrefix('api', { exclude: ['health/live', 'health/ready'] });
  app.enableCors({ origin: env.APP_URL, credentials: true });
  app.useGlobalFilters(new AppErrorFilter(logger));
  app.set('trust proxy', true);
  // Cloud Run sends SIGTERM; let Nest close DB pools and in-flight requests cleanly.
  app.enableShutdownHooks();

  await app.listen(env.PORT);
  logger.info({ port: env.PORT }, 'api listening');
}

bootstrap().catch((error: unknown) => {
  // Logger may not exist yet (e.g. invalid env) — fall back to stderr.
  console.error(error);
  process.exit(1);
});
