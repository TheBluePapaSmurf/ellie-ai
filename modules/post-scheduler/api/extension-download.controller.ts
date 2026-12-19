import { Controller, Get, Inject, Injectable, Query, UseGuards, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { ForbiddenError } from '@ellie/core';
import { EXTENSION_ACCESS_POLICY, type ExtensionAccessPolicy } from '@ellie/mod-auth/contracts';
import { ZodPipe, type RequestUser } from '@ellie/nest-kit';
import { ExtensionDownloadQuery, type ExtensionDownloadDto } from '../contracts';
import type { ExtensionPackager } from '../server';
import { EXTENSION_PACKAGER } from './tokens';

/** Only users the ExtensionAccessPolicy allows (admins and custom-plan customers). */
@Injectable()
export class ExtensionAccessGuard implements CanActivate {
  constructor(@Inject(EXTENSION_ACCESS_POLICY) private readonly policy: ExtensionAccessPolicy) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const user = context.switchToHttp().getRequest<{ user?: RequestUser }>().user;
    if (!user || !(await this.policy.allows(user))) throw new ForbiddenError('The browser extension is available on a custom plan');
    return true;
  }
}

/** Extension page (and Admin → Extension): a short-lived download link for this environment's extension, per browser. */
@UseGuards(ExtensionAccessGuard)
@Controller('extension/download')
export class ExtensionDownloadController {
  constructor(@Inject(EXTENSION_PACKAGER) private readonly packager: ExtensionPackager) {}

  @Get()
  async download(@Query(new ZodPipe(ExtensionDownloadQuery)) { browser }: ExtensionDownloadQuery): Promise<ExtensionDownloadDto> {
    const download = await this.packager.download(browser);
    return download ? { available: true, browser, ...download } : { available: false, browser };
  }
}
