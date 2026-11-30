import { Controller, Get, Inject, Module } from '@nestjs/common';
import type { DbClient } from '@ellie/db';
import { DB } from '@ellie/nest-kit';
import { PresetCategory, toPresetDto, type PromptLibraryDto } from '../contracts';
import { PromptLibrary } from '../server/prompt-library';

export const PROMPT_LIBRARY = Symbol('PROMPT_LIBRARY');

@Controller('prompt-library')
class PromptLibraryController {
  constructor(@Inject(PROMPT_LIBRARY) private readonly library: PromptLibrary) {}

  /** Every category with its presets — labels and structured data only, never prompt text. */
  @Get()
  async list(): Promise<PromptLibraryDto> {
    const grouped = Object.fromEntries(PresetCategory.options.map((c) => [c, []])) as unknown as PromptLibraryDto;
    for (const preset of await this.library.all()) grouped[preset.category].push(toPresetDto(preset));
    return grouped;
  }
}

@Module({
  controllers: [PromptLibraryController],
  providers: [{ provide: PROMPT_LIBRARY, inject: [DB], useFactory: (db: DbClient) => new PromptLibrary(db) }],
  exports: [PROMPT_LIBRARY],
})
export class PromptLibraryApiModule {}
