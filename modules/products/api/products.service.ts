import { Inject, Injectable } from '@nestjs/common';
import { NotFoundError, ValidationError, clampPageSize, newId } from '@ellie/core';
import type { Logger } from '@ellie/observability';
import { LOGGER, STORAGE, URL_SIGNER } from '@ellie/nest-kit';
import type { CachedUrlSigner, StoragePort } from '@ellie/storage';
import type {
  BrandCountDto,
  BulkFavoriteInput,
  BulkProductsInput,
  BulkResultDto,
  CreateProductInput,
  CreateUploadInput,
  ListProductsQuery,
  ProductDetailDto,
  ProductPageDto,
  UpdateProductInput,
  UploadTicket,
} from '../contracts';
import { brandColors, readBrandStyle } from '../domain/brand-style';
import { planImages, uploadPrefix } from '../domain/image-plan';
import { offerProblem, readOffer } from '../domain/offer';
import { decodeProductCursor, searchTerms, toProductPage } from '../domain/product-query';
import {
  PRODUCT_REPOSITORY,
  type ProductImageRecord,
  type ProductRecord,
  type ProductRepository,
} from '../domain/ports';
import { ProductImageIngestor } from '../server/image-ingestor';

const UPLOAD_TTL_SECONDS = 15 * 60;

/** Application service: orchestrates repository, storage and image processing for product use cases. */
@Injectable()
export class ProductsService {
  private readonly ingestor: ProductImageIngestor;

  constructor(
    @Inject(PRODUCT_REPOSITORY) private readonly products: ProductRepository,
    @Inject(STORAGE) private readonly storage: StoragePort,
    @Inject(URL_SIGNER) private readonly urls: CachedUrlSigner,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {
    this.ingestor = new ProductImageIngestor(storage);
  }

  async createUpload(userId: string, input: CreateUploadInput): Promise<UploadTicket> {
    const uploadKey = `${uploadPrefix(userId)}${newId()}`;
    const ticket = await this.storage.createUploadUrl(uploadKey, input.contentType, UPLOAD_TTL_SECONDS);
    return {
      uploadKey,
      url: ticket.url,
      method: ticket.method === 'POST' ? 'POST' : 'PUT',
      headers: ticket.headers,
      expiresAt: ticket.expiresAt.toISOString(),
    };
  }

  async list(userId: string, query: ListProductsQuery): Promise<ProductPageDto> {
    const limit = clampPageSize(query.limit);
    const sort = query.sort ?? 'newest';
    const rows = await this.products.listByUser(userId, {
      limit,
      sort,
      after: decodeProductCursor(query.cursor, sort),
      terms: searchTerms(query.q),
      favorite: query.favorite || undefined,
      brand: query.brand,
      listId: query.listId,
    });
    const page = toProductPage(rows, limit, sort);
    const coverKeys = page.items.flatMap((p) => (p.coverThumbKey ? [p.coverThumbKey] : []));
    const coverUrls = new Map(coverKeys.map((key, i) => [key, i]));
    const signed = await this.urls.urlsFor(coverKeys);

    return {
      nextCursor: page.nextCursor,
      items: page.items.map((p) => ({
        id: p.id,
        name: p.name,
        brand: p.brand,
        imageCount: p.imageCount,
        coverThumbUrl: p.coverThumbKey ? signed[coverUrls.get(p.coverThumbKey)!]! : null,
        priceCents: p.priceCents,
        brandColors: brandColors(readBrandStyle(p.brandStyle)),
        favorite: p.favorite,
        fromShop: p.importedAt !== null,
        updatedAt: p.updatedAt.toISOString(),
      })),
    };
  }

  async get(userId: string, productId: string): Promise<ProductDetailDto> {
    return this.toDetail(await this.requireOwned(userId, productId));
  }

  async create(userId: string, input: CreateProductInput): Promise<ProductDetailDto> {
    assertOfferFits(input.offer ?? null, input.priceCents ?? null);
    const plan = planImages(input.images, [], userId);
    const productId = newId();
    const images = await this.ingestAll(plan.add, userId, productId);
    try {
      const product = await this.products.create({
        id: productId,
        userId,
        name: input.name,
        brand: input.brand,
        description: input.description ?? null,
        priceCents: input.priceCents ?? null,
        tiktokProductId: input.tiktokProductId ?? null,
        offer: input.offer ?? null,
        brandStyle: null,
        images,
      });
      this.discardUploads(plan.add.map((a) => a.uploadKey));
      return this.toDetail(product);
    } catch (error) {
      this.deleteImageObjects(images);
      throw error;
    }
  }

  async update(userId: string, productId: string, input: UpdateProductInput): Promise<ProductDetailDto> {
    const current = await this.requireOwned(userId, productId);
    // The offer must fit the price it will stand next to: a new offer, a new price, or both.
    if (input.offer !== undefined || input.priceCents !== undefined) {
      assertOfferFits(
        input.offer !== undefined ? input.offer : readOffer(current.offer),
        input.priceCents !== undefined ? input.priceCents : current.priceCents,
      );
    }
    const fields = {
      name: input.name,
      brand: input.brand,
      description: input.description,
      priceCents: input.priceCents,
      favorite: input.favorite,
      tiktokProductId: input.tiktokProductId,
      offer: input.offer,
      // A style the user saves is theirs: detection won't overwrite it.
      ...(input.brandStyle !== undefined ? { brandStyle: input.brandStyle ? { ...input.brandStyle, source: 'edited' as const } : null } : {}),
    };

    if (!input.images) return this.toDetail(await this.products.update(productId, fields));

    const plan = planImages(input.images, current.images, userId);
    const added = await this.ingestAll(plan.add, userId, productId);
    let updated: ProductRecord;
    try {
      updated = await this.products.update(productId, fields, { keep: plan.keep, add: added, remove: plan.remove });
    } catch (error) {
      this.deleteImageObjects(added);
      throw error;
    }
    this.discardUploads(plan.add.map((a) => a.uploadKey));
    this.deleteImageObjects(current.images.filter((image) => plan.remove.includes(image.id)));
    return this.toDetail(updated);
  }

  async remove(userId: string, productId: string): Promise<void> {
    if ((await this.products.softDeleteMany(userId, [productId])) === 0) throw new NotFoundError('Product', productId);
  }

  /** Soft-deletes several products at once (they leave every list; earlier content keeps them). */
  async bulkDelete(userId: string, input: BulkProductsInput): Promise<BulkResultDto> {
    return { count: await this.products.softDeleteMany(userId, unique(input.productIds)) };
  }

  async bulkFavorite(userId: string, input: BulkFavoriteInput): Promise<BulkResultDto> {
    return { count: await this.products.setFavoriteMany(userId, unique(input.productIds), input.favorite) };
  }

  /** The brand filter's choices. */
  brands(userId: string): Promise<BrandCountDto[]> {
    return this.products.listBrands(userId);
  }

  private async requireOwned(userId: string, productId: string): Promise<ProductRecord> {
    const product = await this.products.findOwned(userId, productId);
    if (!product) throw new NotFoundError('Product', productId);
    return product;
  }

  private async ingestAll(
    uploads: { uploadKey: string; position: number }[],
    userId: string,
    productId: string,
  ): Promise<ProductImageRecord[]> {
    const results = await Promise.allSettled(
      uploads.map((u) => this.ingestor.ingest(u.uploadKey, { userId, productId }, u.position)),
    );
    const done = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
    const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    if (failed) {
      this.deleteImageObjects(done);
      throw failed.reason;
    }
    return done;
  }

  private async toDetail(product: ProductRecord): Promise<ProductDetailDto> {
    const keys = product.images.flatMap((image) => [image.thumbKey, image.storageKey]);
    const signed = await this.urls.urlsFor(keys);
    return {
      id: product.id,
      name: product.name,
      brand: product.brand,
      description: product.description,
      priceCents: product.priceCents,
      brandStyle: readBrandStyle(product.brandStyle),
      favorite: product.favorite,
      tiktokProductId: product.tiktokProductId,
      offer: readOffer(product.offer),
      createdAt: product.createdAt.toISOString(),
      updatedAt: product.updatedAt.toISOString(),
      images: product.images.map((image, i) => ({
        id: image.id,
        position: image.position,
        width: image.width,
        height: image.height,
        thumbUrl: signed[i * 2]!,
        url: signed[i * 2 + 1]!,
      })),
    };
  }

  /** Best-effort cleanup after commit; failures are logged, never surfaced to the user. */
  private discardUploads(keys: string[]): void {
    this.deleteKeys(keys);
  }

  private deleteImageObjects(images: Pick<ProductImageRecord, 'storageKey' | 'thumbKey'>[]): void {
    const keys = images.flatMap((image) => [image.storageKey, image.thumbKey]);
    this.deleteKeys(keys);
    void this.urls.forget(keys).catch(() => undefined);
  }

  private deleteKeys(keys: string[]): void {
    if (keys.length === 0) return;
    void Promise.allSettled(keys.map((key) => this.storage.deleteObject(key))).then((results) => {
      const failures = results.filter((r) => r.status === 'rejected').length;
      if (failures > 0) this.logger.warn({ failures, keys }, 'storage cleanup incomplete');
    });
  }
}

const unique = (ids: readonly string[]) => [...new Set(ids)];

/** Refuses an offer that doesn't fit the standard price (same rule as Daily pins: `formatOffer`). */
function assertOfferFits(offer: Parameters<typeof offerProblem>[0], priceCents: number | null): void {
  const problem = offerProblem(offer, priceCents);
  if (problem) throw new ValidationError(problem, { field: 'offer' });
}
