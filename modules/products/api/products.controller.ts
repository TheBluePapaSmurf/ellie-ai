import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { CurrentUser, RateLimit, ZodPipe, type RequestUser } from '@ellie/nest-kit';
import {
  CreateProductInput,
  CreateUploadInput,
  DetectBrandStyleInput,
  ListProductsQuery,
  ReadProductDetailsInput,
  UpdateProductInput,
  type ProductDetailDto,
  type ProductDetailsDraftDto,
  type ProductPageDto,
  type UploadTicket,
} from '../contracts';
import { BrandStyleService } from './brand-style.service';
import { ProductDetailsService } from './product-details.service';
import { ProductsService } from './products.service';

const ProductId = z.uuid();

/** Thin HTTP adapter: validation via the shared contracts, logic in ProductsService. */
@Controller('products')
export class ProductsController {
  constructor(
    private readonly products: ProductsService,
    private readonly brandStyles: BrandStyleService,
    private readonly details: ProductDetailsService,
  ) {}

  /** Detects the product's house style from its photos (a text-model call; limited per user). */
  @Post(':id/brand-style/detect')
  @HttpCode(200)
  @RateLimit({ name: 'products:brand-style', limit: 10, windowSeconds: 60 })
  async detectBrandStyle(
    @CurrentUser() user: RequestUser,
    @Param('id', new ZodPipe(ProductId)) id: string,
    @Body(new ZodPipe(DetectBrandStyleInput)) input: DetectBrandStyleInput,
  ): Promise<ProductDetailDto> {
    await this.brandStyles.detect(user.id, id, input);
    return this.products.get(user.id, id);
  }

  /** Reads name, brand, description and price from pasted shop-page text and/or screenshots (nothing stored). */
  @Post('read-details')
  @HttpCode(200)
  @RateLimit({ name: 'products:read-details', limit: 10, windowSeconds: 60 })
  readDetails(
    @CurrentUser() user: RequestUser,
    @Body(new ZodPipe(ReadProductDetailsInput)) input: ReadProductDetailsInput,
  ): Promise<ProductDetailsDraftDto> {
    return this.details.read(user.id, input);
  }

  @Get()
  list(
    @CurrentUser() user: RequestUser,
    @Query(new ZodPipe(ListProductsQuery)) query: ListProductsQuery,
  ): Promise<ProductPageDto> {
    return this.products.list(user.id, query);
  }

  @Post('uploads')
  @RateLimit({ name: 'products:upload', limit: 60, windowSeconds: 60 })
  createUpload(
    @CurrentUser() user: RequestUser,
    @Body(new ZodPipe(CreateUploadInput)) input: CreateUploadInput,
  ): Promise<UploadTicket> {
    return this.products.createUpload(user.id, input);
  }

  @Get(':id')
  get(@CurrentUser() user: RequestUser, @Param('id', new ZodPipe(ProductId)) id: string): Promise<ProductDetailDto> {
    return this.products.get(user.id, id);
  }

  @Post()
  create(
    @CurrentUser() user: RequestUser,
    @Body(new ZodPipe(CreateProductInput)) input: CreateProductInput,
  ): Promise<ProductDetailDto> {
    return this.products.create(user.id, input);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: RequestUser,
    @Param('id', new ZodPipe(ProductId)) id: string,
    @Body(new ZodPipe(UpdateProductInput)) input: UpdateProductInput,
  ): Promise<ProductDetailDto> {
    return this.products.update(user.id, id, input);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentUser() user: RequestUser, @Param('id', new ZodPipe(ProductId)) id: string): Promise<void> {
    await this.products.remove(user.id, id);
  }
}
