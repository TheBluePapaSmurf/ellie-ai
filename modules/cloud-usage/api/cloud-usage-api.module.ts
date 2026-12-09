import { Body, Controller, Get, Global, type DynamicModule, Inject, Injectable, Module, Patch, type CallHandler, type ExecutionContext, type NestInterceptor, type OnApplicationShutdown } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import type { Redis } from 'ioredis';
import { finalize, type Observable } from 'rxjs';
import type { DbClient } from '@ellie/db';
import { CurrentUser, DB, LOGGER, REDIS, RequireRole, ZodPipe, type RequestUser } from '@ellie/nest-kit';
import type { Logger } from '@ellie/observability';
import { CLOUD_BILL_STATS, CLOUD_COST_STATS, CLOUD_METER, CLOUD_PRICES, CLOUD_USAGE_STATS, CloudPricesInput, type CloudMeter, type CloudPricesDto } from '../contracts';
import { PrismaCloudBillStats, PrismaCloudPrices, PrismaCloudUsageStats, RedisCloudMeter } from '../server';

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

/** Admin write path (owner module): the unit prices cloud usage is charged at. */
@RequireRole('admin')
@Controller('admin/cloud-prices')
class AdminCloudPricesController {
  constructor(@Inject(CLOUD_PRICES) private readonly prices: PrismaCloudPrices) {}

  @Get()
  get(): Promise<CloudPricesDto> {
    return this.prices.settings();
  }

  @Patch()
  update(@CurrentUser() admin: RequestUser, @Body(new ZodPipe(CloudPricesInput)) input: CloudPricesInput): Promise<CloudPricesDto> {
    return this.prices.update(admin.id, input);
  }
}

export interface CloudUsageApiOptions {
  /** Euros per US dollar (USD_EUR_RATE): cloud prices are in USD. */
  usdEurRate: number;
  /** GCP_BILLING_EXPORT_TABLE (only whether it's set matters here: the worker reads the bill). */
  billingExportTable?: string;
}

/** Global: the interceptor meters every route; the stats ports feed the admin console. */
@Global()
@Module({})
export class CloudUsageApiModule {
  static forRoot(options: CloudUsageApiOptions): DynamicModule {
    return {
      module: CloudUsageApiModule,
      global: true,
      controllers: [AdminCloudPricesController],
      providers: [
        {
          provide: CLOUD_PRICES,
          inject: [DB],
          useFactory: (db: DbClient) => new PrismaCloudPrices(db),
        },
        {
          provide: CLOUD_METER,
          inject: [REDIS, LOGGER],
          useFactory: (redis: Redis, logger: Logger) => new RedisCloudMeter(redis, logger.child({ component: 'cloud-usage' })),
        },
        {
          provide: CLOUD_USAGE_STATS,
          inject: [DB, CLOUD_PRICES],
          useFactory: (db: DbClient, prices: PrismaCloudPrices) => new PrismaCloudUsageStats(db, { prices, fxRate: options.usdEurRate }),
        },
        { provide: CLOUD_COST_STATS, useExisting: CLOUD_USAGE_STATS },
        {
          provide: CLOUD_BILL_STATS,
          inject: [DB],
          useFactory: (db: DbClient) => new PrismaCloudBillStats(db, Boolean(options.billingExportTable)),
        },
        { provide: APP_INTERCEPTOR, useClass: ComputeTimeInterceptor },
        MeterShutdown,
      ],
      exports: [CLOUD_METER, CLOUD_USAGE_STATS, CLOUD_PRICES, CLOUD_COST_STATS, CLOUD_BILL_STATS],
    };
  }
}
