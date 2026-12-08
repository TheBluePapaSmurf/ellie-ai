import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, UseGuards } from '@nestjs/common';
import { CurrentUser, ZodPipe, type RequestUser } from '@ellie/nest-kit';
import { CreateExtensionTokenInput, type CreatedExtensionTokenDto, type ExtensionTokenDto } from '../contracts';
import type { ExtensionTokens } from '../server';
import { EXTENSION_TOKENS } from './auth.tokens';
import { ExtensionUserGuard } from './extension-access.guard';

/**
 * Connecting the Chrome extension: the signed-in web app creates a token and hands it to the
 * extension. Session only (a token can't create tokens). Only users the ExtensionAccessPolicy allows
 * (admins and custom-plan customers).
 */
@UseGuards(ExtensionUserGuard)
@Controller('extension/tokens')
export class ExtensionTokensController {
  constructor(@Inject(EXTENSION_TOKENS) private readonly tokens: ExtensionTokens) {}

  @Get()
  list(@CurrentUser() user: RequestUser): Promise<ExtensionTokenDto[]> {
    return this.tokens.list(user.id);
  }

  @Post()
  create(@CurrentUser() user: RequestUser, @Body(new ZodPipe(CreateExtensionTokenInput)) input: CreateExtensionTokenInput): Promise<CreatedExtensionTokenDto> {
    return this.tokens.create(user.id, input.name);
  }

  @Delete(':id')
  @HttpCode(204)
  async revoke(@CurrentUser() user: RequestUser, @Param('id') id: string): Promise<void> {
    await this.tokens.revoke(user.id, id);
  }
}
