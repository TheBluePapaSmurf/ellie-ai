import {
  Global,
  Inject,
  Module,
  type DynamicModule,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { systemClock } from '@ellie/core';
import { createPrismaClient, type DbClient } from '@ellie/db';
import type { Logger } from '@ellie/observability';
import { GcsStorage, type StoragePort } from '@ellie/storage';
import { CLOCK, DB, LOGGER, STORAGE } from './tokens';

export interface InfrastructureOptions {
  logger: Logger;
  databaseUrl: string;
  dbPoolSize?: number;
  storage: { bucket: string; projectId?: string; emulatorHost?: string };
}

/**
 * Global module providing shared infrastructure ports once per process — one Prisma pool, one
 * storage client — instead of every feature module creating its own connections.
 */
@Global()
@Module({})
export class InfrastructureModule implements OnApplicationShutdown {
  constructor(@Inject(DB) private readonly db: DbClient) {}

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
          provide: STORAGE,
          useFactory: (): StoragePort => new GcsStorage(options.storage),
        },
      ],
      exports: [LOGGER, CLOCK, DB, STORAGE],
    };
  }

  async onApplicationShutdown(): Promise<void> {
    await this.db.$disconnect();
  }
}
