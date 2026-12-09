import { Global, Inject, Injectable, Module, type CallHandler, type ExecutionContext, type NestInterceptor, type OnApplicationShutdown } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import type { Redis } from 'ioredis';
import { finalize, type Observable } from 'rxjs';
import type { DbClient } from '@ellie/db';
import { DB, LOGGER, REDIS } from '@ellie/nest-kit';
import type { Logger } from '@ellie/observability';
import { CLOUD_METER, CLOUD_USAGE_STATS, type CloudMeter } from '../contracts';
import { PrismaCloudUsageStats, RedisCloudMeter } from '../server';

/** A request longer than this is a stream or a stuck client, not work: counted up to the cap. */
const MAX_REQUEST_MS = 120_000;

/**
 * Adds every signed-in request's handling time to its user (API compute). Event streams are
 * skipped: they hold a connection open while the instance idles.
 */
@Injectable()
export class ComputeTimeInterceptor implements NestInterceptor {
  constructor(@Inject(CLOUD_METER) private readonly meter: CloudMeter) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const http = context.switchToHttp();
    const request = http.getRequest<{ user?: { id?: string } }>();
    const response = http.getResponse<{ getHeader?: (name: string) => unknown }>();
    const start = performance.now();
    return next.handle().pipe(
      finalize(() => {
        const userId = request.user?.id;
        if (!userId) return;
        if (String(response.getHeader?.('content-type') ?? '').includes('text/event-stream')) return;
        this.meter.addCompute('api', userId, Math.min(performance.now() - start, MAX_REQUEST_MS));
      }),
    );
  }
}

@Injectable()
class MeterShutdown implements OnApplicationShutdown {
  constructor(@Inject(CLOUD_METER) private readonly meter: RedisCloudMeter) {}

  async onApplicationShutdown(): Promise<void> {
    await this.meter.close();
  }
}

/** Global: the interceptor meters every route; CLOUD_USAGE_STATS feeds the admin console. */
@Global()
@Module({
  providers: [
    {
      provide: CLOUD_METER,
      inject: [REDIS, LOGGER],
      useFactory: (redis: Redis, logger: Logger) => new RedisCloudMeter(redis, logger.child({ component: 'cloud-usage' })),
    },
    { provide: CLOUD_USAGE_STATS, inject: [DB], useFactory: (db: DbClient) => new PrismaCloudUsageStats(db) },
    { provide: APP_INTERCEPTOR, useClass: ComputeTimeInterceptor },
    MeterShutdown,
  ],
  exports: [CLOUD_METER, CLOUD_USAGE_STATS],
})
export class CloudUsageApiModule {}
