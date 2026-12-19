import { Body, Controller, Delete, Get, Global, HttpCode, Inject, Module, Param, Post, Put } from '@nestjs/common';
import { z } from 'zod';
import type { DbClient } from '@ellie/db';
import { PRESET_SOURCE, type PresetSource } from '@ellie/mod-prompt-library/contracts';
import { CurrentUser, DB, RateLimit, URL_SIGNER, ZodPipe, type RequestUser } from '@ellie/nest-kit';
import type { CachedUrlSigner } from '@ellie/storage';
import { CUSTOM_TEMPLATE_SOURCE, LISTED_TEMPLATES, SaveCustomTemplateInput, type CustomTemplateDto, type TemplateDto, type TemplatePreviewsDto } from '../contracts';
import { CustomTemplates, templatePreviewKeys } from '../server';

const Id = z.uuid();
const CUSTOM_TEMPLATES = Symbol('CUSTOM_TEMPLATES');

@Controller('templates')
class TemplatesController {
  /** Read once per process: the images ship with the code. */
  private readonly keys = templatePreviewKeys();

  constructor(
    @Inject(URL_SIGNER) private readonly urls: CachedUrlSigner,
    @Inject(CUSTOM_TEMPLATES) private readonly custom: CustomTemplates,
  ) {}

  /** The Studio's templates: the user's own first, then Ellie's, each with its example image. */
  @Get()
  async list(@CurrentUser() user: RequestUser): Promise<TemplateDto[]> {
    const [previews, own] = await Promise.all([this.previews(), this.custom.forStudio(user.id)]);
    return [...own, ...LISTED_TEMPLATES.map((template) => ({ ...template, previewUrl: previews[template.id] ?? null }))];
  }

  /** Example image per template id, internal templates included (e.g. the carousel in Daily Drops). */
  @Get('previews')
  previews(): Promise<TemplatePreviewsDto> {
    return this.signAll();
  }

  private async signAll(): Promise<TemplatePreviewsDto> {
    const entries = [...this.keys];
    const urls = await this.urls.urlsFor(entries.map(([, key]) => key)); // one batched (cached) signing call
    return Object.fromEntries(entries.map(([id], i) => [id, urls[i]!]));
  }
}

/** "My templates": the user's own master prompts. Owner-only; the prompt text never leaves their account. */
@Controller('templates/custom')
class CustomTemplatesController {
  constructor(@Inject(CUSTOM_TEMPLATES) private readonly templates: CustomTemplates) {}

  @Get()
  list(@CurrentUser() user: RequestUser): Promise<CustomTemplateDto[]> {
    return this.templates.list(user.id);
  }

  @Get(':id')
  get(@CurrentUser() user: RequestUser, @Param('id', new ZodPipe(Id)) id: string): Promise<CustomTemplateDto> {
    return this.templates.get(user.id, id);
  }

  @Post()
  @RateLimit({ name: 'templates:save', limit: 30, windowSeconds: 60 })
  create(@CurrentUser() user: RequestUser, @Body(new ZodPipe(SaveCustomTemplateInput)) input: SaveCustomTemplateInput): Promise<CustomTemplateDto> {
    return this.templates.create(user.id, input);
  }

  @Put(':id')
  @RateLimit({ name: 'templates:save', limit: 30, windowSeconds: 60 })
  update(
    @CurrentUser() user: RequestUser,
    @Param('id', new ZodPipe(Id)) id: string,
    @Body(new ZodPipe(SaveCustomTemplateInput)) input: SaveCustomTemplateInput,
  ): Promise<CustomTemplateDto> {
    return this.templates.update(user.id, id, input);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentUser() user: RequestUser, @Param('id', new ZodPipe(Id)) id: string): Promise<void> {
    await this.templates.remove(user.id, id);
  }
}

/** Global: provides generation's CUSTOM_TEMPLATE_SOURCE port (implemented here). */
@Global()
@Module({
  controllers: [CustomTemplatesController, TemplatesController],
  providers: [
    { provide: CUSTOM_TEMPLATES, inject: [DB, PRESET_SOURCE], useFactory: (db: DbClient, presets: PresetSource) => new CustomTemplates(db, presets) },
    { provide: CUSTOM_TEMPLATE_SOURCE, useExisting: CUSTOM_TEMPLATES },
  ],
  exports: [CUSTOM_TEMPLATE_SOURCE],
})
export class TemplatesApiModule {}
