import { Controller, Get, Inject } from '@nestjs/common';
import { RequireRole } from '@ellie/nest-kit';
import type { ExtensionDownloadDto } from '../contracts';
import type { ExtensionPackager } from '../server';
import { EXTENSION_PACKAGER } from './tokens';

/** Admin center → Extension: a short-lived download link for this environment's zip. */
@RequireRole('admin')
@Controller('admin/extension')
export class AdminExtensionController {
  constructor(@Inject(EXTENSION_PACKAGER) private readonly packager: ExtensionPackager) {}

  @Get()
  async download(): Promise<ExtensionDownloadDto> {
    const download = await this.packager.download();
    return download ? { available: true, ...download } : { available: false };
  }
}
