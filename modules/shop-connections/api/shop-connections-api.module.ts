import { Body, Controller, Delete, Get, Global, HttpCode, Inject, Module, Post, Query, Redirect, type DynamicModule } from '@nestjs/common';
import type { DbClient } from '@ellie/db';
import type { Logger } from '@ellie/observability';
import { CurrentUser, DB, ExtensionAccess, LOGGER, RateLimit, ZodPipe, type RequestUser } from '@ellie/nest-kit';
import {
  ConnectCallbackQuery,
  SHOP_CATALOG,
  StartConnectInput,
  type ConnectRedirectDto,
  type ShopConnectionsDto,
} from '../contracts';
import { createShopConnections, ShopConnectionsService, type ShopConnectionsOptions } from '../server';

export type ShopConnectionsApiOptions = ShopConnectionsOptions;

@Controller('shop-connections')
class ShopConnectionsController {
  constructor(@Inject(ShopConnectionsService) private readonly connections: ShopConnectionsService) {}

  /** Also for the extension popup (status only: connecting itself needs the browser session). */
  @Get()
  @ExtensionAccess()
  overview(@CurrentUser() user: RequestUser): Promise<ShopConnectionsDto> {
    return this.connections.overview(user.id);
  }

  /** Starts the OAuth flow: the browser goes to TikTok's consent screen. */
  @Post('tiktok-shop/connect')
  @HttpCode(200)
  @RateLimit({ name: 'shop-connections:connect', limit: 10, windowSeconds: 60 })
  connect(@CurrentUser() user: RequestUser, @Body(new ZodPipe(StartConnectInput)) input: StartConnectInput): ConnectRedirectDto {
    return this.connections.start(user.id, input.returnTo);
  }

  /** TikTok → Ellie (the redirect URL registered in Partner Center). Needs the seller's session too. */
  @Get('tiktok-shop/callback')
  @Redirect()
  @RateLimit({ name: 'shop-connections:callback', limit: 20, windowSeconds: 60 })
  async callback(@CurrentUser() user: RequestUser, @Query(new ZodPipe(ConnectCallbackQuery)) query: ConnectCallbackQuery): Promise<{ url: string }> {
    return { url: await this.connections.callback(user.id, query) };
  }

  @Delete('tiktok-shop')
  @HttpCode(204)
  async disconnect(@CurrentUser() user: RequestUser): Promise<void> {
    await this.connections.disconnect(user.id);
  }
}

/** Global: exposes SHOP_CATALOG so products can read the seller's own products through the contract. */
@Global()
@Module({})
export class ShopConnectionsApiModule {
  static forRoot(options: ShopConnectionsApiOptions): DynamicModule {
    return {
      module: ShopConnectionsApiModule,
      controllers: [ShopConnectionsController],
      providers: [
        {
          provide: ShopConnectionsService,
          inject: [DB, LOGGER],
          useFactory: (db: DbClient, logger: Logger) => createShopConnections(db, options, logger),
        },
        { provide: SHOP_CATALOG, useExisting: ShopConnectionsService },
      ],
      exports: [SHOP_CATALOG],
    };
  }
}
