import { Global, Module } from '@nestjs/common';
import type { DbClient } from '@ellie/db';
import type { TextModelRegistry } from '@ellie/ai-providers';
import { MODEL_SOURCE, type ModelSource } from '@ellie/mod-models/contracts';
import { PRODUCT_NAMER, type ProductNamer } from '@ellie/mod-prompt-engine/contracts';
import { DB, LOGGER, TEXT_MODELS } from '@ellie/nest-kit';
import type { Logger } from '@ellie/observability';
import { BRAND_STYLE_PROVIDER, PRODUCT_CATALOG, PRODUCT_NAMES, PRODUCT_READER, type ProductCatalog, type ProductReader } from '../contracts';
import { PRODUCT_LIST_REPOSITORY, PRODUCT_REPOSITORY, SHOP_LINK_READER, type ProductRepository } from '../domain/ports';
import { PrismaProductListRepository } from '../server/prisma-product-list.repository';
import { PrismaProductRepository } from '../server/prisma-product.repository';
import { PrismaProductNames } from '../server/product-names';
import { createProductPorts } from '../server/product-ports';
import { TikTokLinkReader } from '../server/tiktok-link-reader';
import { ProductListsController } from './product-lists.controller';
import { ProductListsService } from './product-lists.service';
import { ProductsController } from './products.controller';
import { BrandStyleService } from './brand-style.service';
import { ProductDetailsService } from './product-details.service';
import { ProductsService } from './products.service';
import { ShopImportService } from './shop-import.service';

/** Global: exposes PRODUCT_READER (and PRODUCT_NAMES) so generation can read products through the contract only. */
@Global()
@Module({
  controllers: [ProductsController, ProductListsController],
  providers: [
    ProductsService,
    ProductListsService,
    BrandStyleService,
    ProductDetailsService,
    ShopImportService,
    { provide: SHOP_LINK_READER, useValue: new TikTokLinkReader() },
    { provide: BRAND_STYLE_PROVIDER, useExisting: BrandStyleService },
    { provide: PRODUCT_REPOSITORY, inject: [DB], useFactory: (db: DbClient) => new PrismaProductRepository(db) },
    { provide: PRODUCT_LIST_REPOSITORY, inject: [DB], useFactory: (db: DbClient) => new PrismaProductListRepository(db) },
    {
      provide: PRODUCT_CATALOG,
      inject: [PRODUCT_REPOSITORY],
      useFactory: (repo: ProductRepository): ProductCatalog => createProductPorts(repo).catalog,
    },
    {
      // Short names and audience on demand (post planning in the Studio); the worker fills them after imports.
      provide: PRODUCT_NAMES,
      inject: [DB, MODEL_SOURCE, TEXT_MODELS, PRODUCT_NAMER, LOGGER],
      useFactory: (db: DbClient, models: ModelSource, textModels: TextModelRegistry, namer: ProductNamer, logger: Logger) =>
        new PrismaProductNames({ db, models, textModels, namer, logger: logger.child({ component: 'product-names' }) }),
    },
    {
      provide: PRODUCT_READER,
      inject: [PRODUCT_REPOSITORY],
      useFactory: (repo: ProductRepository): ProductReader => createProductPorts(repo).reader,
    },
  ],
  exports: [ProductsService, PRODUCT_READER, PRODUCT_CATALOG, PRODUCT_NAMES, BRAND_STYLE_PROVIDER],
})
export class ProductsApiModule {}
