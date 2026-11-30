import { Module } from '@nestjs/common';
import type { DbClient } from '@ellie/db';
import { DB } from '@ellie/nest-kit';
import { PRODUCT_REPOSITORY } from '../domain/ports';
import { PrismaProductRepository } from '../server/prisma-product.repository';
import { ProductsController } from './products.controller';
import { ProductsService } from './products.service';

@Module({
  controllers: [ProductsController],
  providers: [
    ProductsService,
    { provide: PRODUCT_REPOSITORY, inject: [DB], useFactory: (db: DbClient) => new PrismaProductRepository(db) },
  ],
  exports: [ProductsService],
})
export class ProductsApiModule {}
