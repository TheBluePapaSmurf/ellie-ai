import { createHash } from 'node:crypto';
import { inspectImage } from '@ellie/imaging';
import { ValidationError } from '@ellie/core';
import { Prisma, type DbClient } from '@ellie/db';
import type { ShopCatalog, ShopProductImage, ShopProductLookup, ShopProductPage } from '@ellie/mod-shop-connections/contracts';
import {
  MAX_IMAGE_BYTES,
  MAX_SHOWCASE_PRODUCTS,
  type ShowcaseBatchInput,
  type ShowcaseBatchResultDto,
  type ShowcaseProductPayload,
} from '../contracts';
import { isTikTokImageUrl } from '../domain/tiktok-link';
import { toImportDto, type ShopImportStore } from './shop-imports';

const PAGE_SIZE = 50;
const IMAGE_TIMEOUT_MS = 15_000;
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

type Fetch = typeof fetch;

/** Change detection: everything but the photo download links (those expire and change daily). */
export function showcaseHash(product: ShowcaseProductPayload): string {
  const stable = { title: product.title, priceCents: product.priceCents, shopName: product.shopName, images: product.images.map((i) => i.uri) };
  return createHash('sha256').update(JSON.stringify(stable)).digest('hex').slice(0, 32);
}

/**
 * Receives the extension's read of the creator's showcase. Each request upserts its products (one
 * statement); the final request removes products that weren't in this read and queues the
 * showcase import (row + outbox in one transaction, see ShopImportStore.start).
 */
export class ShowcaseReceiver {
  constructor(
    private readonly db: DbClient,
    private readonly store: ShopImportStore,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async receive(userId: string, input: ShowcaseBatchInput): Promise<ShowcaseBatchResultDto> {
    const seenAt = this.now();
    const unique = [...new Map(input.products.map((p) => [p.productId, p])).values()];
    const seen = await this.db.showcaseProduct.count({ where: { userId, syncId: input.syncId } });
    if (seen + unique.length > MAX_SHOWCASE_PRODUCTS) throw new ValidationError(`Ellie takes at most ${MAX_SHOWCASE_PRODUCTS} showcase products`);
    if (unique.length > 0) {
      const rows = unique.map(
        (p) => Prisma.sql`(${userId}, ${p.productId}, ${JSON.stringify(p)}::jsonb, ${showcaseHash(p)}, ${input.syncId}::uuid, ${seenAt})`,
      );
      await this.db.$executeRaw`
        INSERT INTO "showcase_products" ("user_id", "tiktok_product_id", "payload", "hash", "sync_id", "seen_at")
        VALUES ${Prisma.join(rows)}
        ON CONFLICT ("user_id", "tiktok_product_id")
        DO UPDATE SET "payload" = EXCLUDED."payload", "hash" = EXCLUDED."hash", "sync_id" = EXCLUDED."sync_id", "seen_at" = EXCLUDED."seen_at"`;
    }
    if (!input.final) return { received: unique.length, import: null };

    // Only after a complete read: what this read didn't see has left the showcase.
    await this.db.showcaseProduct.deleteMany({ where: { userId, syncId: { not: input.syncId } } });
    const row = await this.store.start(userId, 'showcase');
    return { received: unique.length, import: toImportDto(row, this.now()) };
  }
}

/**
 * The stored showcase as a ShopCatalog, so the own-shop import pipeline (runner, sync, merge rules,
 * conflicts) imports it unchanged. Photos are downloaded from TikTok's image CDN only.
 */
export class ShowcaseCatalog implements ShopCatalog {
  constructor(
    private readonly db: DbClient,
    private readonly fetchFn: Fetch = fetch,
  ) {}

  async listProducts(userId: string, pageToken: string | null): Promise<ShopProductPage> {
    const rows = await this.db.showcaseProduct.findMany({
      where: { userId, ...(pageToken ? { tiktokProductId: { gt: pageToken } } : {}) },
      orderBy: { tiktokProductId: 'asc' },
      take: PAGE_SIZE,
      select: { tiktokProductId: true, hash: true },
    });
    const last = rows.at(-1)?.tiktokProductId ?? null;
    return {
      kind: 'page',
      products: rows.map((r) => ({ productId: r.tiktokProductId, updatedAt: r.hash })),
      nextPageToken: rows.length === PAGE_SIZE ? last : null,
    };
  }

  async findProduct(userId: string, productId: string, options: { maxImages: number }): Promise<ShopProductLookup> {
    const row = await this.db.showcaseProduct.findUnique({
      where: { userId_tiktokProductId: { userId, tiktokProductId: productId } },
      select: { payload: true },
    });
    if (!row) return { kind: 'not-in-shop' };
    const product = row.payload as unknown as ShowcaseProductPayload;
    const images = await this.images(product.images.slice(0, options.maxImages).map((i) => i.url));
    return {
      kind: 'found',
      product: {
        productId,
        title: product.title,
        description: null,
        brand: null,
        shopName: product.shopName ?? 'TikTok Shop',
        regularPriceCents: product.priceCents,
        images,
      },
    };
  }

  /** Downloads in parallel and keeps the usable ones, in the showcase's order. */
  private async images(urls: string[]): Promise<ShopProductImage[]> {
    const results = await Promise.all(urls.map((url) => this.image(url).catch(() => null)));
    return results.filter((r): r is ShopProductImage => r !== null);
  }

  private async image(url: string): Promise<ShopProductImage | null> {
    if (!isTikTokImageUrl(url)) return null;
    const response = await this.fetchFn(url, { signal: AbortSignal.timeout(IMAGE_TIMEOUT_MS), redirect: 'error' }).catch(() => null);
    const contentType = response?.headers.get('content-type')?.split(';')[0]?.trim() ?? '';
    if (!response?.ok || !IMAGE_TYPES.includes(contentType) || Number(response.headers.get('content-length') ?? 0) > MAX_IMAGE_BYTES) {
      await response?.body?.cancel().catch(() => undefined);
      return null;
    }
    const data = new Uint8Array(await response.arrayBuffer());
    if (data.length > MAX_IMAGE_BYTES) return null;
    const info = await inspectImage(Buffer.from(data));
    return { data, contentType: info.mimeType, width: info.width, height: info.height };
  }
}
