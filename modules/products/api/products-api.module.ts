import { Global, Module } from '@nestjs/common';
import type { DbClient } from '@ellie/db';
import { DB } from '@ellie/nest-kit';
import { BRAND_STYLE_PROVIDER, PRODUCT_READER, type ProductReader } from '../contracts';
import { readBrandStyle } from '../domain/brand-style';
import { PRODUCT_REPOSITORY, SHOP_LINK_READER, type ProductRepository } from '../domain/ports';
import { PrismaProductRepository } from '../server/prisma-product.repository';
import { TikTokLinkReader } from '../server/tiktok-link-reader';
import { ProductsController } from './products.controller';
import { BrandStyleService } from './brand-style.service';
import { ProductDetailsService } from './product-details.service';
import { ProductsService } from './products.service';

/** Global: exposes PRODUCT_READER so generation can read products through the contract only. */
@Global()
@Module({
  controllers: [ProductsController],
  providers: [
    ProductsService,
    BrandStyleService,
    ProductDetailsService,
    { provide: SHOP_LINK_READER, useValue: new TikTokLinkReader() },
    { provide: BRAND_STYLE_PROVIDER, useExisting: BrandStyleService },
    { provide: PRODUCT_REPOSITORY, inject: [DB], useFactory: (db: DbClient) => new PrismaProductRepository(db) },
    {
      provide: PRODUCT_READER,
      inject: [PRODUCT_REPOSITORY],
      useFactory: (repo: ProductRepository): ProductReader => ({
        async getForGeneration(userId, productId) {
          const product = await repo.findOwned(userId, productId);
          if (!product) return null;
          return {
            id: product.id,
            name: product.name,
            brand: product.brand,
            description: product.description,
            priceCents: product.priceCents,
            images: product.images.map((i) => ({ id: i.id, storageKey: i.storageKey, contentType: i.contentType })),
            brandStyle: readBrandStyle(product.brandStyle),
          };
        },
      }),
    },
  ],
  exports: [ProductsService, PRODUCT_READER, BRAND_STYLE_PROVIDER],
})
export class ProductsApiModule {}
