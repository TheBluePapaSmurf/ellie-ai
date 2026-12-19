import { Inject, Injectable } from '@nestjs/common';
import { ConflictError, NotFoundError, ValidationError, newId } from '@ellie/core';
import {
  MAX_LIST_PRODUCTS,
  MAX_PRODUCT_LISTS,
  type ChangeListProductsInput,
  type CreateProductListInput,
  type ProductListDto,
  type RenameProductListInput,
} from '../contracts';
import { PRODUCT_LIST_REPOSITORY, type ProductListRecord, type ProductListRepository } from '../domain/ports';

/** The user's named product lists ("Sells well"): owner-only, limited in number and size. */
@Injectable()
export class ProductListsService {
  constructor(@Inject(PRODUCT_LIST_REPOSITORY) private readonly lists: ProductListRepository) {}

  async list(userId: string): Promise<ProductListDto[]> {
    return (await this.lists.list(userId)).map(toDto);
  }

  async create(userId: string, input: CreateProductListInput): Promise<ProductListDto> {
    if ((await this.lists.countLists(userId)) >= MAX_PRODUCT_LISTS) {
      throw new ValidationError(`You can have at most ${MAX_PRODUCT_LISTS} lists. Delete one you no longer use.`, { field: 'name' });
    }
    const created = await this.lists.create({ id: newId(), userId, name: input.name });
    if (created === 'duplicate') throw duplicateName(input.name);
    if (input.productIds.length === 0) return toDto(created);
    // A brand-new list holds at most MAX_BULK_PRODUCTS (the schema's limit), well under MAX_LIST_PRODUCTS.
    const filled = await this.lists.changeProducts(userId, created.id, { add: unique(input.productIds), remove: [] });
    return toDto(filled ?? created);
  }

  async rename(userId: string, listId: string, input: RenameProductListInput): Promise<ProductListDto> {
    const renamed = await this.lists.rename(userId, listId, input.name);
    if (renamed === 'duplicate') throw duplicateName(input.name);
    if (!renamed) throw new NotFoundError('Product list', listId);
    return toDto(renamed);
  }

  async remove(userId: string, listId: string): Promise<void> {
    if (!(await this.lists.delete(userId, listId))) throw new NotFoundError('Product list', listId);
  }

  async changeProducts(userId: string, listId: string, input: ChangeListProductsInput): Promise<ProductListDto> {
    const current = await this.lists.find(userId, listId);
    if (!current) throw new NotFoundError('Product list', listId);
    const add = unique(input.add);
    const remove = unique(input.remove).filter((id) => !add.includes(id));
    // Upper bound (some ids may already be in the list or not be the user's): refuse only what surely won't fit.
    const room = Math.max(0, MAX_LIST_PRODUCTS - current.productCount + remove.length);
    if (add.length > room) {
      throw new ValidationError(`A list holds at most ${MAX_LIST_PRODUCTS} products.`, { field: 'add', room });
    }
    const changed = await this.lists.changeProducts(userId, listId, { add, remove });
    if (!changed) throw new NotFoundError('Product list', listId);
    return toDto(changed);
  }
}

const unique = (ids: readonly string[]) => [...new Set(ids)];

function duplicateName(name: string): ConflictError {
  return new ConflictError(`You already have a list called “${name}”.`, { field: 'name' });
}

function toDto(list: ProductListRecord): ProductListDto {
  return { id: list.id, name: list.name, productCount: list.productCount, updatedAt: list.updatedAt.toISOString() };
}
