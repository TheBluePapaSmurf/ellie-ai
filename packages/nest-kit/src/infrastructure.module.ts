import {
  Global,
  Inject,
  Module,
  type DynamicModule,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { Redis } from 'ioredis';
import { systemClock, type CachePort } from '@ellie/core';
import { createPrismaClient, type DbClient } from '@ellie/db';
import type { Logger } from '@ellie/observability';
import { CachedUrlSigner, GcsStorage, type StoragePort } from '@ellie/storage';
import { RedisCache, RedisInvalidationBus, RedisLimiter, type InvalidationBus, type Limiter } from '@ellie/queue';
import { CACHE, CLOCK, DB, INVALIDATION_BUS, LOGGER, RATE_LIMITER, REDIS, STORAGE, URL_SIGNER } from './tokens';

export interface InfrastructureOptions {
  logger: Logger;
  databaseUrl: string;
  dbPoolSize?: number;
  redisUrl: string;
  storage: { bucket: string; projectId?: string; emulatorHost?: string };
}

/**
 * Global module providing shared infrastructure ports once per process — one Prisma pool, one
 * Redis connection, one storage client — instead of every feature module creating its own.
 */
@Global()
@Module({})
export class InfrastructureModule implements OnApplicationShutdown {
  constructor(
    @Inject(DB) private readonly db: DbClient,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  static forRoot(options: InfrastructureOptions): DynamicModule {
    return {
      module: InfrastructureModule,
      providers: [
        { provide: LOGGER, useValue: options.logger },
        { provide: CLOCK, useValue: systemClock },
        {
          provide: DB,
          useFactory: () =>
            createPrismaClient(options.databaseUrl, { poolSize: options.dbPoolSize ?? 10 }),
        },
        {
          provide: REDIS,
          useFactory: () => new Redis(options.redisUrl, { lazyConnect: false, maxRetriesPerRequest: 3 }),
        },
        { provide: CACHE, inject: [REDIS], useFactory: (redis: Redis): CachePort => new RedisCache(redis) },
        { provide: RATE_LIMITER, inject: [REDIS], useFactory: (redis: Redis): Limiter => new RedisLimiter(redis) },
        {
          provide: INVALIDATION_BUS,
          inject: [REDIS],
          useFactory: (redis: Redis): InvalidationBus => new RedisInvalidationBus(redis, redis.duplicate()),
        },
        { provide: STORAGE, useFactory: (): StoragePort => new GcsStorage(options.storage) },
        {
          provide: URL_SIGNER,
          inject: [STORAGE, CACHE],
          useFactory: (storage: StoragePort, cache: CachePort) => new CachedUrlSigner(storage, cache),
        },
      ],
      exports: [LOGGER, CLOCK, DB, REDIS, CACHE, RATE_LIMITER, INVALIDATION_BUS, STORAGE, URL_SIGNER],
    };
  }

  async onApplicationShutdown(): Promise<void> {
    await Promise.allSettled([this.db.$disconnect(), this.redis.quit()]);
  }
}
