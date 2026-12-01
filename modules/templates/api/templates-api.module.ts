import { Controller, Get, Module } from '@nestjs/common';
import { LISTED_TEMPLATES, type TemplateDto } from '../contracts';

@Controller('templates')
class TemplatesController {
  @Get()
  list(): readonly TemplateDto[] {
    return LISTED_TEMPLATES;
  }
}

@Module({ controllers: [TemplatesController] })
export class TemplatesApiModule {}
