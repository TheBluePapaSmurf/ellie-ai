import { Global, Module } from '@nestjs/common';
import type { DbClient } from '@ellie/db';
import { DB, STORAGE } from '@ellie/nest-kit';
import type { StoragePort } from '@ellie/storage';
import { MEDIA_ASSET_READER, MEDIA_ASSET_WRITER } from '../contracts';
import { PrismaMediaAssetReader } from '../server/media-asset-reader';
import { PrismaMediaAssetWriter } from '../server/media-asset-writer';

/** Phase 4: provides the asset writer port. Phase 5 adds the library endpoints and editor. */
@Global()
@Module({
  providers: [
    {
      provide: MEDIA_ASSET_WRITER,
      inject: [DB, STORAGE],
      useFactory: (db: DbClient, storage: StoragePort) => new PrismaMediaAssetWriter(db, storage),
    },
    { provide: MEDIA_ASSET_READER, inject: [DB], useFactory: (db: DbClient) => new PrismaMediaAssetReader(db) },
  ],
  exports: [MEDIA_ASSET_WRITER, MEDIA_ASSET_READER],
})
export class MediaApiModule {}
