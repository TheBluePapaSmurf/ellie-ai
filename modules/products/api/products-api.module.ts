import { Global, Module } from '@nestjs/common';
import type { DbClient } from '@ellie/db';
import { DB } from '@ellie/nest-kit';
import { PRODUCT_READER, type ProductReader } from '../contracts';
import { PRODUCT_REPOSITORY, type ProductRepository } from '../domain/ports';
import { PrismaProductRepository } from '../server/prisma-product.repository';
import { ProductsController } from './products.controller';
import { ProductsService } from './products.service';

/** Global: exposes PRODUCT_READER so generation can read products through the contract only. */
@Global()
@Module({
  controllers: [ProductsController],
  providers: [
    ProductsService,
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
            images: product.images.map((i) => ({ id: i.id, storageKey: i.storageKey, contentType: i.contentType })),
          };
        },
      }),
    },
  ],
  exports: [ProductsService, PRODUCT_READER],
})
export class ProductsApiModule {}
