import { AI_COST_STATS, type AiCostStats } from '@ellie/mod-ai-usage/contracts';
import { Global, Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import type { Redis } from 'ioredis';
import type { DbClient } from '@ellie/db';
import { CUSTOM_PLAN_MEMBERS, USAGE_CHARGE_READER, type CustomPlanMembers, type UsageChargeReader } from '@ellie/mod-custom-plans/contracts';
import { MEDIA_ASSET_READER, type MediaAssetReader } from '@ellie/mod-media/contracts';
import { MODEL_SOURCE, type ModelSource } from '@ellie/mod-models/contracts';
import { DB, REDIS, URL_SIGNER } from '@ellie/nest-kit';
import type { CachedUrlSigner } from '@ellie/storage';
import { GenerationEventHub } from '../server/events';
import { JobViews } from '../server/job-views';
import { GenerationController } from './generation.controller';
import { GenerationService } from './generation.service';
import { GENERATION_JOBS, GENERATION_REQUESTER, GENERATION_STATS } from '../contracts';
import { PrismaGenerationStats } from '../server/generation-stats';
import { UsageReport } from '../server/usage-report';
import { EVENT_HUB, JOB_VIEWS, USAGE_REPORT } from './tokens';
import { CarouselController } from './carousel.controller';
import { CarouselPlanningService } from './carousel-planning.service';
import { ChatController } from './chat.controller';
import { ChatPlanningService } from './chat-planning.service';
import { CopyController } from './copy.controller';
import { HeadlineService } from './headline.service';
import { PostPlanningService } from './post-planning.service';
import { PostsController } from './posts.controller';
import { UsageController } from './usage.controller';

/** Global: other modules start generations through the GENERATION_REQUESTER contract token. */
@Global()
@Module({
  controllers: [GenerationController, CarouselController, ChatController, CopyController, PostsController, UsageController],
  providers: [
    GenerationService,
    CarouselPlanningService,
    ChatPlanningService,
    PostPlanningService,
    HeadlineService,
    { provide: GENERATION_REQUESTER, useExisting: GenerationService },
    { provide: GENERATION_JOBS, useExisting: GenerationService },
    { provide: GENERATION_STATS, inject: [DB], useFactory: (db: DbClient) => new PrismaGenerationStats(db) },
    {
      provide: USAGE_REPORT,
      inject: [DB, USAGE_CHARGE_READER, CUSTOM_PLAN_MEMBERS, MODEL_SOURCE, AI_COST_STATS],
      useFactory: (db: DbClient, charges: UsageChargeReader, customPlans: CustomPlanMembers, models: ModelSource, aiCalls: AiCostStats) =>
        new UsageReport({ db, charges, customPlans, models, aiCalls }),
    },
    {
      provide: JOB_VIEWS,
      inject: [DB, MEDIA_ASSET_READER, URL_SIGNER, USAGE_CHARGE_READER],
      useFactory: (db: DbClient, assets: MediaAssetReader, urls: CachedUrlSigner, charges: UsageChargeReader) => new JobViews(db, assets, urls, charges),
    },
    {
      provide: EVENT_HUB,
      inject: [REDIS],
      // Subscriber connections can't run normal commands: use a dedicated duplicate.
      useFactory: (redis: Redis) => new GenerationEventHub(redis.duplicate()),
    },
  ],
  exports: [GENERATION_REQUESTER, GENERATION_JOBS, GENERATION_STATS],
})
export class GenerationApiModule implements OnApplicationShutdown {
  constructor(@Inject(EVENT_HUB) private readonly hub: GenerationEventHub) {}

  async onApplicationShutdown(): Promise<void> {
    await this.hub.close();
  }
}
