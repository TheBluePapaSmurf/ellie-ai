import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { z } from 'zod';
import { CurrentUser, RateLimit, ZodPipe, type RequestUser } from '@ellie/nest-kit';
import {
  ChangeListProductsInput,
  CreateProductListInput,
  RenameProductListInput,
  type ProductListDto,
} from '../contracts';
import { ProductListsService } from './product-lists.service';

const ListId = z.uuid();

/** The user's named product lists. Thin HTTP adapter: validation via the shared contracts. */
@Controller('product-lists')
export class ProductListsController {
  constructor(private readonly lists: ProductListsService) {}

  @Get()
  list(@CurrentUser() user: RequestUser): Promise<ProductListDto[]> {
    return this.lists.list(user.id);
  }

  @Post()
  @RateLimit({ name: 'product-lists:write', limit: 60, windowSeconds: 60 })
  create(@CurrentUser() user: RequestUser, @Body(new ZodPipe(CreateProductListInput)) input: CreateProductListInput): Promise<ProductListDto> {
    return this.lists.create(user.id, input);
  }

  @Patch(':id')
  @RateLimit({ name: 'product-lists:write', limit: 60, windowSeconds: 60 })
  rename(
    @CurrentUser() user: RequestUser,
    @Param('id', new ZodPipe(ListId)) id: string,
    @Body(new ZodPipe(RenameProductListInput)) input: RenameProductListInput,
  ): Promise<ProductListDto> {
    return this.lists.rename(user.id, id, input);
  }

  /** Deletes the list; its products stay in the library. */
  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentUser() user: RequestUser, @Param('id', new ZodPipe(ListId)) id: string): Promise<void> {
    await this.lists.remove(user.id, id);
  }

  /** Adds and/or removes products (only the user's own live products go in). */
  @Patch(':id/products')
  @RateLimit({ name: 'product-lists:write', limit: 60, windowSeconds: 60 })
  changeProducts(
    @CurrentUser() user: RequestUser,
    @Param('id', new ZodPipe(ListId)) id: string,
    @Body(new ZodPipe(ChangeListProductsInput)) input: ChangeListProductsInput,
  ): Promise<ProductListDto> {
    return this.lists.changeProducts(user.id, id, input);
  }
}
