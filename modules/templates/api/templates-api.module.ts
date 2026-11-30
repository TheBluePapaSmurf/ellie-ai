import { Controller, Get, Module } from '@nestjs/common';
import { TEMPLATES, type TemplateDto } from '../contracts';

@Controller('templates')
class TemplatesController {
  @Get()
  list(): readonly TemplateDto[] {
    return TEMPLATES;
  }
}

@Module({ controllers: [TemplatesController] })
export class TemplatesApiModule {}
