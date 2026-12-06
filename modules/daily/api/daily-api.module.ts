import { Module } from '@nestjs/common';
import type { TextModelRegistry } from '@ellie/ai-providers';
import type { DbClient } from '@ellie/db';
import { CREDIT_LEDGER, type CreditLedger } from '@ellie/mod-credits/contracts';
import { GENERATION_JOBS, GENERATION_REQUESTER, type GenerationJobs, type GenerationRequester } from '@ellie/mod-generation/contracts';
import { MODEL_SOURCE, type ModelSource } from '@ellie/mod-models/contracts';
import { PRODUCT_CATALOG, type ProductCatalog } from '@ellie/mod-products/contracts';
import { POST_COPYWRITER, type PostCopywriter } from '@ellie/mod-prompt-engine/contracts';
import { DB, LOGGER, TEXT_MODELS } from '@ellie/nest-kit';
import type { Logger } from '@ellie/observability';
import { DailyCopy, DailyRunner } from '../server';
import { DailyController } from './daily.controller';
import { DailyService } from './daily.service';
import { DAILY_RUNNER } from './tokens';

/**
 * Daily Drops in the API: settings, pins, the feed, and "Run now" (an outbox message). The
 * runner is here only to draft previews; drops themselves are made by the worker.
 */
@Module({
  controllers: [DailyController],
  providers: [
    DailyService,
    {
      provide: DAILY_RUNNER,
      inject: [DB, PRODUCT_CATALOG, GENERATION_REQUESTER, GENERATION_JOBS, CREDIT_LEDGER, MODEL_SOURCE, TEXT_MODELS, POST_COPYWRITER, LOGGER],
      useFactory: (
        db: DbClient,
        catalog: ProductCatalog,
        requester: GenerationRequester,
        jobs: GenerationJobs,
        ledger: CreditLedger,
        models: ModelSource,
        textModels: TextModelRegistry,
        writer: PostCopywriter,
        logger: Logger,
      ) => {
        const log = logger.child({ component: 'daily' });
        return new DailyRunner({ db, catalog, requester, jobs, ledger, models, copy: new DailyCopy({ models, textModels, writer, logger: log }), logger: log });
      },
    },
  ],
})
export class DailyApiModule {}
