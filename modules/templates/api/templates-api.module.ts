import { Controller, Get, Inject, Module } from '@nestjs/common';
import { URL_SIGNER } from '@ellie/nest-kit';
import type { CachedUrlSigner } from '@ellie/storage';
import { LISTED_TEMPLATES, type TemplateDto, type TemplatePreviewsDto } from '../contracts';
import { templatePreviewKeys } from '../server';

@Controller('templates')
class TemplatesController {
  /** Read once per process: the images ship with the code. */
  private readonly keys = templatePreviewKeys();

  constructor(@Inject(URL_SIGNER) private readonly urls: CachedUrlSigner) {}

  /** The Studio's templates, each with its example image. */
  @Get()
  async list(): Promise<TemplateDto[]> {
    const previews = await this.previews();
    return LISTED_TEMPLATES.map((template) => ({ ...template, previewUrl: previews[template.id] ?? null }));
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

@Module({ controllers: [TemplatesController] })
export class TemplatesApiModule {}
