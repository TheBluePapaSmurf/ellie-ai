import { Global, Module } from '@nestjs/common';
import { AI_COST_ESTIMATOR, type AiCostEstimator } from '@ellie/mod-ai-usage/contracts';
import type { TextModelRegistry } from '@ellie/ai-providers';
import type { DbClient } from '@ellie/db';
import { EXTENSION_ACCESS_POLICY, USER_DIRECTORY, type UserDirectory } from '@ellie/mod-auth/contracts';
import { CREDIT_LEDGER, CREDIT_PRICER, type CreditLedger, type CreditPricer } from '@ellie/mod-credits/contracts';
import { CUSTOM_PLAN_MEMBERS, type CustomPlanMembers } from '@ellie/mod-custom-plans/contracts';
import { GENERATION_JOBS, GENERATION_REQUESTER, type GenerationJobs, type GenerationRequester } from '@ellie/mod-generation/contracts';
import { MODEL_SOURCE, type ModelSource } from '@ellie/mod-models/contracts';
import { PRODUCT_CATALOG, type ProductCatalog } from '@ellie/mod-products/contracts';
import { POST_COPYWRITER, type PostCopywriter } from '@ellie/mod-prompt-engine/contracts';
import { CUSTOM_TEMPLATE_SOURCE, type CustomTemplateSource } from '@ellie/mod-templates/contracts';
import { DB, LOGGER, TEXT_MODELS } from '@ellie/nest-kit';
import type { Logger } from '@ellie/observability';
import { DAILY_POSTS } from '../contracts';
import { DailyAccess, DailyCopy, DailyRunner } from '../server';
import { DailyAccessController, DailyAccessGuard } from './daily-access';
import { DailyPostsReader } from './daily-posts';
import { DailyController, DailyExtensionController } from './daily.controller';
import { DailyService } from './daily.service';
import { DAILY_ACCESS, DAILY_RUNNER } from './tokens';

/**
 * Daily Drops in the API (admins and custom-plan customers only): settings, pins, the feed, and
 * "Run now" (an outbox message). The
 * runner is here only to draft previews; drops themselves are made by the worker. Global: exposes
 * DAILY_POSTS (complete drops) to the TikTok scheduler through the contract, and
 * EXTENSION_ACCESS_POLICY (who may use the Chrome extension).
 */
@Global()
@Module({
  controllers: [DailyController, DailyExtensionController, DailyAccessController],
  providers: [
    DailyService,
    DailyAccessGuard,
    {
      provide: DAILY_ACCESS,
      inject: [USER_DIRECTORY, CUSTOM_PLAN_MEMBERS],
      useFactory: (users: UserDirectory, plans: CustomPlanMembers) => new DailyAccess({ users, plans }),
    },
    // The Chrome extension starts and schedules Daily Drops: same audience.
    { provide: EXTENSION_ACCESS_POLICY, useExisting: DAILY_ACCESS },
    { provide: DAILY_POSTS, useClass: DailyPostsReader },
    {
      provide: DAILY_RUNNER,
      inject: [DB, PRODUCT_CATALOG, GENERATION_REQUESTER, GENERATION_JOBS, CREDIT_LEDGER, MODEL_SOURCE, AI_COST_ESTIMATOR, CREDIT_PRICER, TEXT_MODELS, POST_COPYWRITER, LOGGER, CUSTOM_TEMPLATE_SOURCE],
      useFactory: (
        db: DbClient,
        catalog: ProductCatalog,
        requester: GenerationRequester,
        jobs: GenerationJobs,
        ledger: CreditLedger,
        models: ModelSource,
        costs: AiCostEstimator,
        pricer: CreditPricer,
        textModels: TextModelRegistry,
        writer: PostCopywriter,
        logger: Logger,
        templates: CustomTemplateSource,
      ) => {
        const log = logger.child({ component: 'daily' });
        return new DailyRunner({ db, catalog, requester, jobs, ledger, models, costs, pricer, templates, copy: new DailyCopy({ models, textModels, writer, logger: log }), logger: log });
      },
    },
  ],
  exports: [DAILY_POSTS, EXTENSION_ACCESS_POLICY],
})
export class DailyApiModule {}
