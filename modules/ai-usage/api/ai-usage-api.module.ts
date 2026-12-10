import { Global, Module, type DynamicModule } from '@nestjs/common';
import type { DbClient } from '@ellie/db';
import { MODEL_SOURCE, type ModelSource } from '@ellie/mod-models/contracts';
import { DB, LOGGER } from '@ellie/nest-kit';
import type { Logger } from '@ellie/observability';
import { AI_CALL_LOG, AI_COST_ESTIMATOR, AI_COST_STATS } from '../contracts';
import { PrismaAiCallLog, PrismaAiCostStats, PrismaCostEstimator } from '../server';

export interface AiUsageApiOptions {
  /** Euros per US dollar (provider prices are in USD). */
  usdEurRate: number;
}

/** Provides AI_CALL_LOG to every module (global): the API shell wraps TEXT_MODELS / TRANSCRIBER with it. */
@Global()
@Module({})
export class AiUsageApiModule {
  static forRoot(options: AiUsageApiOptions): DynamicModule {
    return {
      module: AiUsageApiModule,
      providers: [
        {
          provide: AI_CALL_LOG,
          useFactory: (db: DbClient, models: ModelSource, logger: Logger) => new PrismaAiCallLog({ db, models, fxRate: options.usdEurRate, logger }),
          inject: [DB, MODEL_SOURCE, LOGGER],
        },
        { provide: AI_COST_STATS, useFactory: (db: DbClient) => new PrismaAiCostStats(db), inject: [DB] },
        { provide: AI_COST_ESTIMATOR, useFactory: (db: DbClient, models: ModelSource) => new PrismaCostEstimator(db, models), inject: [DB, MODEL_SOURCE] },
      ],
      exports: [AI_CALL_LOG, AI_COST_STATS, AI_COST_ESTIMATOR],
    };
  }
}
