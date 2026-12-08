import { Global, Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import type { Redis } from 'ioredis';
import type { DbClient } from '@ellie/db';
import { MEDIA_ASSET_READER, type MediaAssetReader } from '@ellie/mod-media/contracts';
import { DB, REDIS, URL_SIGNER } from '@ellie/nest-kit';
import type { CachedUrlSigner } from '@ellie/storage';
import { GenerationEventHub } from '../server/events';
import { JobViews } from '../server/job-views';
import { GenerationController } from './generation.controller';
import { GenerationService } from './generation.service';
import { GENERATION_JOBS, GENERATION_REQUESTER, GENERATION_STATS } from '../contracts';
import { PrismaGenerationStats } from '../server/generation-stats';
import { EVENT_HUB, JOB_VIEWS } from './tokens';
import { CarouselController } from './carousel.controller';
import { CarouselPlanningService } from './carousel-planning.service';
import { ChatController } from './chat.controller';
import { ChatPlanningService } from './chat-planning.service';
import { CopyController } from './copy.controller';
import { HeadlineService } from './headline.service';
import { PostPlanningService } from './post-planning.service';
import { PostsController } from './posts.controller';

/** Global: other modules start generations through the GENERATION_REQUESTER contract token. */
@Global()
@Module({
  controllers: [GenerationController, CarouselController, ChatController, CopyController, PostsController],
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
      provide: JOB_VIEWS,
      inject: [DB, MEDIA_ASSET_READER, URL_SIGNER],
      useFactory: (db: DbClient, assets: MediaAssetReader, urls: CachedUrlSigner) => new JobViews(db, assets, urls),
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
