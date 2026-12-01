import { Body, Controller, Delete, Get, Global, HttpCode, Inject, Module, Param, Patch, Post } from '@nestjs/common';
import { z } from 'zod';
import type { DbClient } from '@ellie/db';
import { AVATAR_SOURCE, GENERATION_REQUESTER, type GenerationRequester } from '@ellie/mod-generation/contracts';
import { MEDIA_ASSET_READER, type MediaAssetReader } from '@ellie/mod-media/contracts';
import { PRESET_SOURCE, type PresetSource } from '@ellie/mod-prompt-library/contracts';
import { CurrentUser, DB, RateLimit, URL_SIGNER, ZodPipe, type RequestUser } from '@ellie/nest-kit';
import type { CachedUrlSigner } from '@ellie/storage';
import {
  CreateAvatarInput,
  RegenerateAvatarInput,
  RenameAvatarInput,
  type AvatarDto,
} from '../contracts';
import { PrismaAvatarSource } from '../server/avatar-store';
import { AvatarsService } from '../server/avatars-service';

const Id = z.uuid();
const AVATARS_SERVICE = Symbol('AVATARS_SERVICE');

@Controller('avatars')
class AvatarsController {
  constructor(@Inject(AVATARS_SERVICE) private readonly avatars: AvatarsService) {}

  @Get()
  list(@CurrentUser() user: RequestUser): Promise<AvatarDto[]> {
    return this.avatars.list(user.id);
  }

  @Post()
  @RateLimit({ name: 'avatars:create', limit: 10, windowSeconds: 60 })
  create(@CurrentUser() user: RequestUser, @Body(new ZodPipe(CreateAvatarInput)) input: CreateAvatarInput): Promise<AvatarDto> {
    return this.avatars.create(user.id, input);
  }

  @Post(':id/regenerate')
  @RateLimit({ name: 'avatars:create', limit: 10, windowSeconds: 60 })
  regenerate(
    @CurrentUser() user: RequestUser,
    @Param('id', new ZodPipe(Id)) id: string,
    @Body(new ZodPipe(RegenerateAvatarInput)) input: RegenerateAvatarInput,
  ): Promise<AvatarDto> {
    return this.avatars.regenerate(user.id, id, input);
  }

  @Patch(':id')
  rename(
    @CurrentUser() user: RequestUser,
    @Param('id', new ZodPipe(Id)) id: string,
    @Body(new ZodPipe(RenameAvatarInput)) input: RenameAvatarInput,
  ): Promise<AvatarDto> {
    return this.avatars.rename(user.id, id, input.name);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentUser() user: RequestUser, @Param('id', new ZodPipe(Id)) id: string): Promise<void> {
    await this.avatars.remove(user.id, id);
  }
}

/** Global: provides generation's AVATAR_SOURCE port (implemented here). */
@Global()
@Module({
  controllers: [AvatarsController],
  providers: [
    {
      provide: AVATARS_SERVICE,
      inject: [DB, GENERATION_REQUESTER, PRESET_SOURCE, MEDIA_ASSET_READER, URL_SIGNER],
      useFactory: (db: DbClient, generation: GenerationRequester, presets: PresetSource, assets: MediaAssetReader, urls: CachedUrlSigner) =>
        new AvatarsService({ db, generation, presets, assets, urls }),
    },
    {
      provide: AVATAR_SOURCE,
      inject: [DB, MEDIA_ASSET_READER],
      useFactory: (db: DbClient, assets: MediaAssetReader) => new PrismaAvatarSource(db, assets),
    },
  ],
  exports: [AVATAR_SOURCE],
})
export class AvatarsApiModule {}
