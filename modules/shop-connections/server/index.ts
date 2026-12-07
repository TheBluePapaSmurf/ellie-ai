import type { DbClient } from '@ellie/db';
import type { Logger } from '@ellie/observability';
import type { ShopGateway } from '../domain/ports';
import { DemoShopGateway } from './demo-shop-gateway';
import { PrismaShopConnectionRepository } from './prisma-shop-connection.repository';
import { AesTokenCipher, HmacStateSigner } from './secrets';
import { ShopConnectionsService } from './shop-connections-service';
import { TikTokShopGateway } from './tiktok-shop-gateway';

export { ShopConnectionsService };

export interface ShopConnectionsOptions {
  appUrl: string;
  /** Tokens are encrypted and OAuth state is signed with keys derived from it. */
  authSecret: string;
  production: boolean;
  /** TikTok Shop Partner Center app. Unset: demo gateway in development, feature off in production. */
  tiktokShop?: { appKey: string; appSecret: string; serviceId: string };
}

/** The provider gateway for this environment, or null when TikTok Shop isn't available here. */
export function shopGatewayFor(options: ShopConnectionsOptions): ShopGateway | null {
  if (options.tiktokShop) return new TikTokShopGateway(options.tiktokShop);
  return options.production ? null : new DemoShopGateway(options.appUrl);
}

/** One composition for API and worker: the service is also the ShopCatalog port. */
export function createShopConnections(db: DbClient, options: ShopConnectionsOptions, logger: Logger): ShopConnectionsService {
  return new ShopConnectionsService(
    new PrismaShopConnectionRepository(db),
    shopGatewayFor(options),
    new AesTokenCipher(options.authSecret),
    new HmacStateSigner(options.authSecret),
    logger,
    { appUrl: options.appUrl },
  );
}
