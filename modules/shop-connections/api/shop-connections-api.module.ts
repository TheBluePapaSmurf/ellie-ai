import { Body, Controller, Delete, Get, Global, HttpCode, Inject, Module, Post, Query, Redirect, type DynamicModule } from '@nestjs/common';
import type { DbClient } from '@ellie/db';
import type { Logger } from '@ellie/observability';
import { CurrentUser, DB, LOGGER, RateLimit, ZodPipe, type RequestUser } from '@ellie/nest-kit';
import {
  ConnectCallbackQuery,
  SHOP_CATALOG,
  StartConnectInput,
  type ConnectRedirectDto,
  type ShopConnectionsDto,
} from '../contracts';
import { SHOP_CONNECTION_REPOSITORY, type ShopConnectionRepository, type ShopGateway } from '../domain/ports';
import { DemoShopGateway } from '../server/demo-shop-gateway';
import { PrismaShopConnectionRepository } from '../server/prisma-shop-connection.repository';
import { AesTokenCipher, HmacStateSigner } from '../server/secrets';
import { ShopConnectionsService } from '../server/shop-connections-service';
import { TikTokShopGateway } from '../server/tiktok-shop-gateway';

export interface ShopConnectionsApiOptions {
  appUrl: string;
  /** Tokens are encrypted and OAuth state is signed with keys derived from it. */
  authSecret: string;
  production: boolean;
  /** TikTok Shop Partner Center app. Unset: demo gateway in development, feature off in production. */
  tiktokShop?: { appKey: string; appSecret: string; serviceId: string };
}

@Controller('shop-connections')
class ShopConnectionsController {
  constructor(@Inject(ShopConnectionsService) private readonly connections: ShopConnectionsService) {}

  @Get()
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
    const gateway = (): ShopGateway | null => {
      if (options.tiktokShop) return new TikTokShopGateway(options.tiktokShop);
      return options.production ? null : new DemoShopGateway(options.appUrl);
    };
    return {
      module: ShopConnectionsApiModule,
      controllers: [ShopConnectionsController],
      providers: [
        { provide: SHOP_CONNECTION_REPOSITORY, inject: [DB], useFactory: (db: DbClient) => new PrismaShopConnectionRepository(db) },
        {
          provide: ShopConnectionsService,
          inject: [SHOP_CONNECTION_REPOSITORY, LOGGER],
          useFactory: (repo: ShopConnectionRepository, logger: Logger) =>
            new ShopConnectionsService(
              repo,
              gateway(),
              new AesTokenCipher(options.authSecret),
              new HmacStateSigner(options.authSecret),
              logger,
              { appUrl: options.appUrl },
            ),
        },
        { provide: SHOP_CATALOG, useExisting: ShopConnectionsService },
      ],
      exports: [SHOP_CATALOG],
    };
  }
}
