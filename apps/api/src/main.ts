import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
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

  const app = await NestFactory.create(AppModule.register(env, logger), {
    logger: new NestPinoLogger(logger),
    bufferLogs: true,
  });
  app.setGlobalPrefix('api', { exclude: ['health/live', 'health/ready'] });
  app.enableCors({ origin: env.APP_URL, credentials: true });
  app.useGlobalFilters(new AppErrorFilter(logger));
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
