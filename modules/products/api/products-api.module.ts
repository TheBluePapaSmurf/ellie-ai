import { Global, Module } from '@nestjs/common';
import type { DbClient } from '@ellie/db';
import { CUSTOM_PLAN_LISTENER, CUSTOM_PLAN_MEMBERS, type CustomPlanMembers } from '@ellie/mod-custom-plans/contracts';
import type { Logger } from '@ellie/observability';
import { DB, LOGGER, STORAGE } from '@ellie/nest-kit';
import type { StoragePort } from '@ellie/storage';
import { BRAND_STYLE_PROVIDER, PRODUCT_CATALOG, PRODUCT_READER, type ProductCatalog, type ProductReader } from '../contracts';
import { PRODUCT_REPOSITORY, SHOP_LINK_READER, type ProductRepository } from '../domain/ports';
import { PrismaProductRepository } from '../server/prisma-product.repository';
import { LibraryAssignmentListener, ProductLibrary } from '../server/product-library';
import { createProductPorts } from '../server/product-ports';
import { TikTokLinkReader } from '../server/tiktok-link-reader';
import { ProductsController } from './products.controller';
import { BrandStyleService } from './brand-style.service';
import { ProductDetailsService } from './product-details.service';
import { ProductsService } from './products.service';
import { ShopImportService } from './shop-import.service';

/**
 * Global: exposes PRODUCT_READER so generation can read products through the contract only, and
 * implements custom-plans' CUSTOM_PLAN_LISTENER (a new member gets the admin's product library).
 */
@Global()
@Module({
  controllers: [ProductsController],
  providers: [
    ProductsService,
    BrandStyleService,
    ProductDetailsService,
    ShopImportService,
    { provide: SHOP_LINK_READER, useValue: new TikTokLinkReader() },
    {
      provide: ProductLibrary,
      inject: [DB, PRODUCT_REPOSITORY, STORAGE, CUSTOM_PLAN_MEMBERS, LOGGER],
      useFactory: (db: DbClient, repo: ProductRepository, storage: StoragePort, members: CustomPlanMembers, logger: Logger) =>
        new ProductLibrary({ db, repo, storage, members, logger: logger.child({ component: 'product-library' }) }),
    },
    { provide: CUSTOM_PLAN_LISTENER, inject: [DB], useFactory: (db: DbClient) => new LibraryAssignmentListener(db) },
    { provide: BRAND_STYLE_PROVIDER, useExisting: BrandStyleService },
    { provide: PRODUCT_REPOSITORY, inject: [DB], useFactory: (db: DbClient) => new PrismaProductRepository(db) },
    {
      provide: PRODUCT_CATALOG,
      inject: [PRODUCT_REPOSITORY],
      useFactory: (repo: ProductRepository): ProductCatalog => createProductPorts(repo).catalog,
    },
    {
      provide: PRODUCT_READER,
      inject: [PRODUCT_REPOSITORY],
      useFactory: (repo: ProductRepository): ProductReader => createProductPorts(repo).reader,
    },
  ],
  exports: [ProductsService, PRODUCT_READER, PRODUCT_CATALOG, BRAND_STYLE_PROVIDER, CUSTOM_PLAN_LISTENER],
})
export class ProductsApiModule {}
