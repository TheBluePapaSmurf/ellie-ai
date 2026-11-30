import { Body, Controller, Delete, Get, Global, Inject, Module, Param, Put } from '@nestjs/common';
import { z } from 'zod';
import type { DbClient } from '@ellie/db';
import { MEDIA_ASSET_READER, MEDIA_ASSET_WRITER, type MediaAssetReader, type MediaAssetWriter } from '@ellie/mod-media/contracts';
import { PRESET_SOURCE, type PresetSource } from '@ellie/mod-prompt-library/contracts';
import { CurrentUser, DB, STORAGE, URL_SIGNER, ZodPipe, type RequestUser } from '@ellie/nest-kit';
import type { CachedUrlSigner, StoragePort } from '@ellie/storage';
import { OVERLAY_APPLIER, SaveEditInput, type EditDto } from '../contracts';
import { EditorService } from '../server/editor-service';

const Id = z.uuid();

@Controller('editor')
class EditorController {
  constructor(@Inject(OVERLAY_APPLIER) private readonly editor: EditorService) {}

  @Get(':assetId')
  get(@CurrentUser() user: RequestUser, @Param('assetId', new ZodPipe(Id)) assetId: string): Promise<EditDto> {
    return this.editor.get(user.id, assetId);
  }

  @Put(':assetId')
  save(
    @CurrentUser() user: RequestUser,
    @Param('assetId', new ZodPipe(Id)) assetId: string,
    @Body(new ZodPipe(SaveEditInput)) input: SaveEditInput,
  ): Promise<EditDto> {
    return this.editor.save(user.id, assetId, input.document);
  }

  /** Removes all text and goes back to the original image. */
  @Delete(':assetId')
  revert(@CurrentUser() user: RequestUser, @Param('assetId', new ZodPipe(Id)) assetId: string): Promise<EditDto> {
    return this.editor.revert(user.id, assetId);
  }
}

@Global()
@Module({
  controllers: [EditorController],
  providers: [
    {
      provide: OVERLAY_APPLIER,
      inject: [DB, MEDIA_ASSET_READER, MEDIA_ASSET_WRITER, STORAGE, URL_SIGNER, PRESET_SOURCE],
      useFactory: (
        db: DbClient,
        assets: MediaAssetReader,
        media: MediaAssetWriter,
        storage: StoragePort,
        urls: CachedUrlSigner,
        presets: PresetSource,
      ) => new EditorService({ db, assets, media, storage, urls, presets }),
    },
  ],
  exports: [OVERLAY_APPLIER],
})
export class EditorApiModule {}
