import { createHash } from 'node:crypto';
import { NotFoundError, ValidationError, newId } from '@ellie/core';
import type { Logger } from '@ellie/observability';
import type { ShopCatalog, ShopProduct, ShopProductImage, ShopProductRef } from '@ellie/mod-shop-connections/contracts';
import type { StoragePort } from '@ellie/storage';
import { MAX_PRODUCT_IMAGES, type ImportConflictDto, type ImportField } from '../contracts';
import { uploadPrefix } from '../domain/image-plan';
import type { ProductImageRecord, ProductRecord, ProductRepository } from '../domain/ports';
import {
  freshSnapshot,
  mergeShopProduct,
  readSnapshot,
  settleSnapshot,
  shopValues,
  unchangedSince,
  type ShopValues,
} from '../domain/shop-import';
import { ProductImageIngestor } from './image-ingestor';

/** What happened to one shop product. */
export type SyncOutcome =
  | { kind: 'created' | 'updated' | 'unchanged'; conflict: ImportConflictDto | null }
  /** This product couldn't be imported; the import goes on with the next. */
  | { kind: 'failed'; reason: 'not-in-shop' | 'no-photos' | 'unavailable' | 'error' }
  /** The connection itself doesn't work: the whole import stops. */
  | { kind: 'stop'; problem: 'not-connected' | 'reconnect' };

export interface ShopProductSyncDeps {
  repo: ProductRepository;
  storage: StoragePort;
  /** Own shop or showcase: only `findProduct` is used. */
  catalog: Pick<ShopCatalog, 'findProduct'>;
  logger: Logger;
  /** Drops cached signed URLs of deleted photos (API and worker share the Redis cache). */
  forgetUrls?: (keys: string[]) => Promise<void>;
  now?: () => Date;
}

/**
 * Brings one product from the seller's TikTok Shop into the library: creates it, follows the shop
 * where the seller didn't edit, and reports conflicts where they did (domain/shop-import.ts).
 * Photos go the normal way: stored as the user's upload, then ingested (original + thumbnail).
 */
export class ShopProductSync {
  private readonly ingestor: ProductImageIngestor;
  private readonly now: () => Date;

  constructor(private readonly deps: ShopProductSyncDeps) {
    this.ingestor = new ProductImageIngestor(deps.storage);
    this.now = deps.now ?? (() => new Date());
  }

  async sync(userId: string, ref: ShopProductRef): Promise<SyncOutcome> {
    const existing = await this.deps.repo.findByShopProduct(userId, ref.productId);
    const snapshot = existing ? readSnapshot(existing.shopSnapshot) : null;
    if (existing && unchangedSince(snapshot, ref.updatedAt)) return { kind: 'unchanged', conflict: null };

    const lookup = await this.deps.catalog.findProduct(userId, ref.productId, { maxImages: MAX_PRODUCT_IMAGES });
    if (lookup.kind === 'not-connected' || lookup.kind === 'reconnect') return { kind: 'stop', problem: lookup.kind };
    if (lookup.kind !== 'found') return { kind: 'failed', reason: lookup.kind };
    if (lookup.product.images.length === 0) return { kind: 'failed', reason: 'no-photos' };

    try {
      return existing ? await this.update(existing, lookup.product, ref.updatedAt) : await this.create(userId, lookup.product, ref.updatedAt);
    } catch (error) {
      this.deps.logger.warn({ err: error, shopProductId: ref.productId }, 'shop product import failed');
      return { kind: 'failed', reason: 'error' };
    }
  }

  /**
   * The seller settles a conflict: `useShop` fields take the shop's current value, the other
   * `fields` stay as edited. Either way the snapshot moves on, so the same change isn't asked again.
   */
  async settle(userId: string, productId: string, fields: readonly ImportField[], useShop: readonly ImportField[]): Promise<void> {
    const product = await this.deps.repo.findOwned(userId, productId);
    if (!product) throw new NotFoundError('Product', productId);
    if (!product.tiktokProductId) throw new ValidationError('This product isn’t linked to your TikTok Shop.');
    const lookup = await this.deps.catalog.findProduct(userId, product.tiktokProductId, { maxImages: MAX_PRODUCT_IMAGES });
    if (lookup.kind !== 'found') {
      throw new ValidationError(
        lookup.kind === 'not-in-shop'
          ? 'This product is no longer in your TikTok Shop.'
          : lookup.kind === 'unavailable'
            ? 'TikTok Shop didn’t answer right now. Try again in a moment.'
            : 'Connect your TikTok Shop again first.',
      );
    }
    const incoming = shopValues(lookup.product, hashes(lookup.product.images));
    const take = fields.filter((field) => useShop.includes(field));
    const patch = Object.fromEntries(take.filter((f) => f !== 'images').map((f) => [f, incoming[f as Exclude<ImportField, 'images'>]]));

    let added: ProductImageRecord[] | null = null;
    if (take.includes('images')) {
      added = await this.ingestAll(userId, product.id, lookup.product.images);
      if (added.length === 0) throw new ValidationError('The shop’s photos couldn’t be used. Keep your own photos for now.');
    }
    const snapshot = settleSnapshot(readSnapshot(product.shopSnapshot), incoming, fields, added ? added.map((i) => i.id) : product.images.map((i) => i.id));
    await this.write(product, { ...patch, shopSnapshot: snapshot, importedAt: this.now() }, added);
  }

  private async create(userId: string, shop: ShopProduct, shopUpdatedAt: string | null): Promise<SyncOutcome> {
    const productId = newId();
    const images = await this.ingestAll(userId, productId, shop.images);
    if (images.length === 0) return { kind: 'failed', reason: 'no-photos' };
    const incoming = shopValues(shop, hashes(shop.images));
    try {
      await this.deps.repo.create({
        id: productId,
        userId,
        name: incoming.name,
        brand: incoming.brand,
        description: incoming.description,
        priceCents: incoming.priceCents,
        tiktokProductId: shop.productId,
        brandStyle: null,
        shopSnapshot: freshSnapshot(incoming, images.map((i) => i.id), shopUpdatedAt),
        importedAt: this.now(),
        images,
      });
    } catch (error) {
      this.deleteObjects(images);
      throw error;
    }
    return { kind: 'created', conflict: null };
  }

  private async update(product: ProductRecord, shop: ShopProduct, shopUpdatedAt: string | null): Promise<SyncOutcome> {
    const incoming = shopValues(shop, hashes(shop.images));
    const current = { ...product, imageIds: product.images.map((i) => i.id) };
    const snapshot = readSnapshot(product.shopSnapshot);
    const merge = mergeShopProduct(current, snapshot, incoming, shopUpdatedAt);
    const conflict = merge.conflicts.length > 0 ? conflictOf(product, incoming, merge.conflicts) : null;
    const changed = Object.keys(merge.patch).length > 0 || merge.replaceImages;

    let added: ProductImageRecord[] | null = null;
    if (merge.replaceImages) {
      added = await this.ingestAll(product.userId, product.id, shop.images);
      if (added.length === 0) return { kind: 'failed', reason: 'no-photos' };
      merge.snapshot.imageIds = added.map((i) => i.id);
    }
    if (changed) {
      await this.write(product, { ...merge.patch, shopSnapshot: merge.snapshot, importedAt: this.now() }, added);
      return { kind: 'updated', conflict };
    }
    // Only the snapshot moved (e.g. a field the seller had already set to the shop's value).
    if (JSON.stringify(merge.snapshot) !== JSON.stringify(snapshot ?? {})) {
      await this.deps.repo.update(product.id, { shopSnapshot: merge.snapshot });
    }
    return { kind: 'unchanged', conflict };
  }

  /** Writes fields (+ a full photo replacement) in one transaction; old photo objects go after commit. */
  private async write(product: ProductRecord, fields: Parameters<ProductRepository['update']>[1], added: ProductImageRecord[] | null): Promise<void> {
    try {
      await this.deps.repo.update(product.id, fields, added ? { keep: [], add: added, remove: product.images.map((i) => i.id) } : undefined);
    } catch (error) {
      if (added) this.deleteObjects(added);
      throw error;
    }
    if (added) this.deleteObjects(product.images);
  }

  /** Each photo becomes the user's upload, then a product image; unusable photos are skipped. */
  private async ingestAll(userId: string, productId: string, images: readonly ShopProductImage[]): Promise<ProductImageRecord[]> {
    const results = await Promise.allSettled(
      images.slice(0, MAX_PRODUCT_IMAGES).map(async (image, position) => {
        const uploadKey = `${uploadPrefix(userId)}${newId()}`;
        await this.deps.storage.putObject(uploadKey, Buffer.from(image.data), { contentType: image.contentType });
        try {
          return await this.ingestor.ingest(uploadKey, { userId, productId }, position);
        } finally {
          void this.deps.storage.deleteObject(uploadKey).catch(() => undefined);
        }
      }),
    );
    const done = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
    const skipped = results.length - done.length;
    if (skipped > 0) this.deps.logger.info({ productId, skipped }, 'shop photos skipped');
    // Positions stay contiguous (0 = cover) when a photo was skipped.
    return done.sort((a, b) => a.position - b.position).map((image, position) => ({ ...image, position }));
  }

  private deleteObjects(images: Pick<ProductImageRecord, 'storageKey' | 'thumbKey'>[]): void {
    const keys = images.flatMap((image) => [image.storageKey, image.thumbKey]);
    if (keys.length === 0) return;
    void Promise.allSettled(keys.map((key) => this.deps.storage.deleteObject(key))).then((results) => {
      const failures = results.filter((r) => r.status === 'rejected').length;
      if (failures > 0) this.deps.logger.warn({ failures }, 'storage cleanup incomplete');
    });
    void this.deps.forgetUrls?.(keys).catch(() => undefined);
  }
}

/** Identity of the shop's photos as downloaded, in the shop's order. */
function hashes(images: readonly ShopProductImage[]): string[] {
  return images.slice(0, MAX_PRODUCT_IMAGES).map((image) => createHash('sha256').update(image.data).digest('hex'));
}

function conflictOf(product: ProductRecord, incoming: ShopValues, fields: ImportField[]): ImportConflictDto {
  return {
    productId: product.id,
    productName: product.name,
    fields: fields.map((field) =>
      field === 'images'
        ? { field, current: product.images.length, shop: incoming.imageHashes.length }
        : { field, current: product[field], shop: incoming[field] },
    ),
  };
}
