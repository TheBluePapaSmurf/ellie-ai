import type { CursorPosition } from '@ellie/core';

export interface ProductImageRecord {
  id: string;
  position: number;
  storageKey: string;
  thumbKey: string;
  contentType: string;
  width: number;
  height: number;
  sizeBytes: number;
}

export interface ProductRecord {
  id: string;
  userId: string;
  name: string;
  brand: string;
  description: string | null;
  createdAt: Date;
  updatedAt: Date;
  images: ProductImageRecord[];
}

export interface ProductSummaryRecord {
  id: string;
  name: string;
  brand: string;
  createdAt: Date;
  updatedAt: Date;
  imageCount: number;
  coverThumbKey: string | null;
}

export interface ProductFieldChanges {
  name?: string;
  brand?: string;
  description?: string | null;
}

export interface ProductImageChanges {
  keep: { id: string; position: number }[];
  add: ProductImageRecord[];
  remove: string[];
}

/** Persistence port. Every read is scoped to the owner, so cross-user access is impossible by construction. */
export interface ProductRepository {
  /** Returns up to `limit + 1` rows (the extra row signals a next page). Newest first. */
  listByUser(userId: string, page: { limit: number; after: CursorPosition | null }): Promise<ProductSummaryRecord[]>;
  findOwned(userId: string, productId: string): Promise<ProductRecord | null>;
  create(product: Omit<ProductRecord, 'createdAt' | 'updatedAt'>): Promise<ProductRecord>;
  update(productId: string, fields: ProductFieldChanges, images?: ProductImageChanges): Promise<ProductRecord>;
  softDelete(userId: string, productId: string): Promise<boolean>;
}

export const PRODUCT_REPOSITORY = Symbol('PRODUCT_REPOSITORY');
