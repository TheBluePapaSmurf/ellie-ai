import { Body, Controller, Delete, Get, Global, HttpCode, Inject, Module, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import type { DbClient } from '@ellie/db';
import { CurrentUser, DB, STORAGE, URL_SIGNER, ZodPipe, type RequestUser } from '@ellie/nest-kit';
import type { CachedUrlSigner, StoragePort } from '@ellie/storage';
import {
  CreateExportInput,
  DeleteMediaInput,
  ListMediaQuery,
  MEDIA_ASSET_READER,
  MEDIA_ASSET_WRITER,
  MEDIA_RETENTION,
  type DeleteMediaResult,
  type MediaAssetDetailDto,
  type MediaExportDto,
  type MediaPageDto,
} from '../contracts';
import { PrismaMediaAssetReader } from '../server/media-asset-reader';
import { PrismaMediaAssetWriter } from '../server/media-asset-writer';
import { MediaLibrary } from '../server/media-library';

const Id = z.uuid();
const MEDIA_LIBRARY = Symbol('MEDIA_LIBRARY');

@Controller('media')
class MediaController {
  constructor(@Inject(MEDIA_LIBRARY) private readonly library: MediaLibrary) {}

  @Get()
  list(@CurrentUser() user: RequestUser, @Query(new ZodPipe(ListMediaQuery)) query: ListMediaQuery): Promise<MediaPageDto> {
    return this.library.list(user.id, query);
  }

  @Post('exports')
  createExport(@CurrentUser() user: RequestUser, @Body(new ZodPipe(CreateExportInput)) input: CreateExportInput): Promise<MediaExportDto> {
    return this.library.createExport(user.id, input);
  }

  /** Deletes up to 100 images at once. */
  @Post('delete')
  @HttpCode(200)
  removeMany(@CurrentUser() user: RequestUser, @Body(new ZodPipe(DeleteMediaInput)) input: DeleteMediaInput): Promise<DeleteMediaResult> {
    return this.library.remove(user.id, input.assetIds);
  }

  @Get('exports/:id')
  getExport(@CurrentUser() user: RequestUser, @Param('id', new ZodPipe(Id)) id: string): Promise<MediaExportDto> {
    return this.library.getExport(user.id, id);
  }

  @Get(':id')
  get(@CurrentUser() user: RequestUser, @Param('id', new ZodPipe(Id)) id: string): Promise<MediaAssetDetailDto> {
    return this.library.get(user.id, id);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentUser() user: RequestUser, @Param('id', new ZodPipe(Id)) id: string): Promise<void> {
    await this.library.remove(user.id, [id]);
  }
}

/** Global: other api modules use the media ports through their contract tokens. */
@Global()
@Module({
  controllers: [MediaController],
  providers: [
    {
      provide: MEDIA_ASSET_WRITER,
      inject: [DB, STORAGE, URL_SIGNER],
      useFactory: (db: DbClient, storage: StoragePort, urls: CachedUrlSigner) => new PrismaMediaAssetWriter(db, storage, urls),
    },
    { provide: MEDIA_ASSET_READER, inject: [DB], useFactory: (db: DbClient) => new PrismaMediaAssetReader(db) },
    {
      provide: MEDIA_LIBRARY,
      inject: [DB, STORAGE, URL_SIGNER],
      useFactory: (db: DbClient, storage: StoragePort, urls: CachedUrlSigner) => new MediaLibrary(db, storage, urls),
    },
    { provide: MEDIA_RETENTION, useExisting: MEDIA_LIBRARY },
  ],
  exports: [MEDIA_ASSET_WRITER, MEDIA_ASSET_READER, MEDIA_RETENTION],
})
export class MediaApiModule {}
