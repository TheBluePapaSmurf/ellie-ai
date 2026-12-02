import { Controller, Get, Global, Inject, Module, type OnModuleInit } from '@nestjs/common';
import type { DbClient } from '@ellie/db';
import { DB, INVALIDATION_BUS, URL_SIGNER } from '@ellie/nest-kit';
import type { CachedUrlSigner } from '@ellie/storage';
import { InvalidationTopic, type InvalidationBus } from '@ellie/queue';
import { PRESET_ADMIN, PRESET_SOURCE, PresetCategory, toPresetDto, type PromptLibraryDto } from '../contracts';
import { PrismaPresetAdmin } from '../server/preset-admin';
import { PromptLibrary } from '../server/prompt-library';

export const PROMPT_LIBRARY = Symbol('PROMPT_LIBRARY');

@Controller('prompt-library')
class PromptLibraryController {
  constructor(
    @Inject(PROMPT_LIBRARY) private readonly library: PromptLibrary,
    @Inject(URL_SIGNER) private readonly urls: CachedUrlSigner,
  ) {}

  /** Every category with its presets — labels, structured data and example images, never prompt text. */
  @Get()
  async list(): Promise<PromptLibraryDto> {
    const presets = await this.library.all();
    const keys = presets.flatMap((p) => (p.previewImageKey ? [p.previewImageKey] : []));
    const signed = new Map(keys.map((key, i) => [key, i]));
    const urls = await this.urls.urlsFor(keys); // one batched (cached) signing call
    const grouped = Object.fromEntries(PresetCategory.options.map((c) => [c, []])) as unknown as PromptLibraryDto;
    for (const preset of presets) {
      const url = preset.previewImageKey ? urls[signed.get(preset.previewImageKey)!]! : null;
      grouped[preset.category].push(toPresetDto(preset, url));
    }
    return grouped;
  }
}

@Global()
@Module({
  controllers: [PromptLibraryController],
  providers: [
    { provide: PROMPT_LIBRARY, inject: [DB], useFactory: (db: DbClient) => new PromptLibrary(db) },
    { provide: PRESET_SOURCE, useExisting: PROMPT_LIBRARY },
    {
      provide: PRESET_ADMIN,
      inject: [DB, PROMPT_LIBRARY, INVALIDATION_BUS],
      useFactory: (db: DbClient, library: PromptLibrary, bus: InvalidationBus) =>
        new PrismaPresetAdmin(db, library, () => bus.publish(InvalidationTopic.Presets)),
    },
  ],
  exports: [PROMPT_LIBRARY, PRESET_SOURCE, PRESET_ADMIN],
})
export class PromptLibraryApiModule implements OnModuleInit {
  constructor(
    @Inject(PROMPT_LIBRARY) private readonly library: PromptLibrary,
    @Inject(INVALIDATION_BUS) private readonly bus: InvalidationBus,
  ) {}

  /** Another instance changed a preset: drop this instance's cached library. */
  async onModuleInit(): Promise<void> {
    await this.bus.subscribe(InvalidationTopic.Presets, () => this.library.invalidate());
  }
}
