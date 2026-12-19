import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { CurrentUser, ExtensionAccess, RateLimit, ZodPipe, type RequestUser } from '@ellie/nest-kit';
import {
  BulkFavoriteInput,
  BulkProductsInput,
  CreateProductInput,
  CreateUploadInput,
  DetectBrandStyleInput,
  ListProductsQuery,
  ReadProductDetailsInput,
  ResolveImportConflictInput,
  ShowcaseBatchInput,
  UpdateProductInput,
  type BrandCountDto,
  type BulkResultDto,
  type ShowcaseBatchResultDto,
  type ShopImportDto,
  type ShopImportOverviewDto,
  type ProductDetailDto,
  type ProductDetailsDraftDto,
  type ProductPageDto,
  type UploadTicket,
} from '../contracts';
import { BrandStyleService } from './brand-style.service';
import { ProductDetailsService } from './product-details.service';
import { ProductsService } from './products.service';
import { ShopImportService } from './shop-import.service';

const ProductId = z.uuid();

/** Thin HTTP adapter: validation via the shared contracts, logic in ProductsService. */
@Controller('products')
export class ProductsController {
  constructor(
    private readonly products: ProductsService,
    private readonly brandStyles: BrandStyleService,
    private readonly details: ProductDetailsService,
    private readonly imports: ShopImportService,
  ) {}

  /** The newest import from the seller's own TikTok Shop (null = never imported). Also for the extension popup. */
  @Get('shop-import')
  @ExtensionAccess()
  async latestImport(@CurrentUser() user: RequestUser): Promise<ShopImportOverviewDto> {
    return { latest: await this.imports.latest(user.id) };
  }

  /** Queues an import of every live product in the seller's connected TikTok Shop (runs in the worker). Also for the extension popup. */
  @Post('shop-import')
  @ExtensionAccess()
  @HttpCode(202)
  @RateLimit({ name: 'products:shop-import', limit: 5, windowSeconds: 3600 })
  startImport(@CurrentUser() user: RequestUser): Promise<ShopImportDto> {
    return this.imports.start(user.id);
  }

  /**
   * The extension's read of the creator's TikTok showcase, in requests of ≤ 50 products. The final
   * request removes products that left the showcase and queues the import (runs in the worker).
   */
  @Post('showcase')
  @ExtensionAccess()
  @HttpCode(200)
  @RateLimit({ name: 'products:showcase', limit: 120, windowSeconds: 3600 })
  receiveShowcase(@CurrentUser() user: RequestUser, @Body(new ZodPipe(ShowcaseBatchInput)) input: ShowcaseBatchInput): Promise<ShowcaseBatchResultDto> {
    return this.imports.receiveShowcase(user.id, input);
  }

  /** Settles one product's conflicts: listed fields take the shop's value, the others stay as edited. */
  @Post('shop-import/:importId/resolve')
  @HttpCode(200)
  @RateLimit({ name: 'products:shop-import-resolve', limit: 60, windowSeconds: 60 })
  resolveImportConflict(
    @CurrentUser() user: RequestUser,
    @Param('importId', new ZodPipe(ProductId)) importId: string,
    @Body(new ZodPipe(ResolveImportConflictInput)) input: ResolveImportConflictInput,
  ): Promise<ShopImportDto> {
    return this.imports.resolve(user.id, importId, input);
  }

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

  /** Brands in the user's library with their product counts (the brand filter's choices). */
  @Get('brands')
  brands(@CurrentUser() user: RequestUser): Promise<BrandCountDto[]> {
    return this.products.brands(user.id);
  }

  /** Favourites (or un-favourites) several products at once. */
  @Post('bulk/favorite')
  @HttpCode(200)
  @RateLimit({ name: 'products:bulk', limit: 30, windowSeconds: 60 })
  bulkFavorite(@CurrentUser() user: RequestUser, @Body(new ZodPipe(BulkFavoriteInput)) input: BulkFavoriteInput): Promise<BulkResultDto> {
    return this.products.bulkFavorite(user.id, input);
  }

  /** Soft-deletes several products at once; earlier content keeps them, lists drop them. */
  @Post('bulk/delete')
  @HttpCode(200)
  @RateLimit({ name: 'products:bulk', limit: 30, windowSeconds: 60 })
  bulkDelete(@CurrentUser() user: RequestUser, @Body(new ZodPipe(BulkProductsInput)) input: BulkProductsInput): Promise<BulkResultDto> {
    return this.products.bulkDelete(user.id, input);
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
