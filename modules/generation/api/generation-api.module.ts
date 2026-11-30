import { Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import type { Redis } from 'ioredis';
import type { DbClient } from '@ellie/db';
import { MEDIA_ASSET_READER, type MediaAssetReader } from '@ellie/mod-media/contracts';
import { DB, REDIS, URL_SIGNER } from '@ellie/nest-kit';
import type { CachedUrlSigner } from '@ellie/storage';
import { GenerationEventHub } from '../server/events';
import { JobViews } from '../server/job-views';
import { GenerationController } from './generation.controller';
import { GenerationService } from './generation.service';
import { EVENT_HUB, JOB_VIEWS } from './tokens';

@Module({
  controllers: [GenerationController],
  providers: [
    GenerationService,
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
})
export class GenerationApiModule implements OnApplicationShutdown {
  constructor(@Inject(EVENT_HUB) private readonly hub: GenerationEventHub) {}

  async onApplicationShutdown(): Promise<void> {
    await this.hub.close();
  }
}
