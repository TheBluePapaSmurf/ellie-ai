import { NotFoundError, newId } from '@ellie/core';
import { Prisma, type DbClient } from '@ellie/db';

import { EXTENSION_BY_FORMAT, createThumbnail, inspectImage } from '@ellie/imaging';
import type { CachedUrlSigner, StoragePort } from '@ellie/storage';
import {
  MEDIA_VARIANT_SIZES,
  type GeneratedImageInput,
  type MediaAssetWriter,
  type MediaVariants,
  type StoredMediaAsset,
} from '../contracts';

const IMMUTABLE = 'public, max-age=31536000, immutable';
const REVALIDATE = 'private, max-age=0, must-revalidate';

const variantKeys = (base: string): MediaVariants =>
  Object.fromEntries(MEDIA_VARIANT_SIZES.map((size) => [`${size}`, `${base}_${size}.webp`])) as MediaVariants;

/** Stores images + WebP variants and records them as media assets. */
export class PrismaMediaAssetWriter implements MediaAssetWriter {
  constructor(
    private readonly db: DbClient,
    private readonly storage: StoragePort,
    /** Optional: forget cached signed URLs when an object is overwritten. */
    private readonly urls?: CachedUrlSigner,
  ) {}

  async saveGeneratedImage(input: GeneratedImageInput): Promise<StoredMediaAsset> {
    const existing = await this.db.mediaAsset.findUnique({
      where: { generationItemId: input.generationItemId },
      select: { id: true, storageKey: true, contentType: true, variants: true, width: true, height: true },
    });
    if (existing) return existing as StoredMediaAsset;

    const info = await inspectImage(input.image.data);
    // Deterministic keys (per item): a retry overwrites instead of creating orphans.
    const base = `users/${input.userId}/generations/${input.generationJobId}/${input.generationItemId}`;
    const storageKey = `${base}.${EXTENSION_BY_FORMAT[info.format]}`;
    const variants = variantKeys(base);
    await this.storeWithVariants(storageKey, variants, input.image.data, info.mimeType, IMMUTABLE);

    const asset = await this.db.mediaAsset.upsert({
      where: { generationItemId: input.generationItemId },
      update: {},
      create: {
        id: newId(),
        userId: input.userId,
        source: 'generation',
        kind: input.kind ?? 'content',
        generationItemId: input.generationItemId,
        generationJobId: input.generationJobId,
        productId: input.productId,
        templateId: input.templateId,
        modelKey: input.modelKey,
        storageKey,
        variants,
        contentType: info.mimeType,
        width: info.width,
        height: info.height,
        sizeBytes: info.sizeBytes,
      },
      select: { id: true, storageKey: true, contentType: true, variants: true, width: true, height: true },
    });
    return asset as StoredMediaAsset;
  }

  async setDisplayVersion(userId: string, assetId: string, image: { mimeType: string; data: Buffer } | null): Promise<void> {
    const asset = await this.db.mediaAsset.findFirst({
      where: { id: assetId, userId, deletedAt: null },
      select: { storageKey: true, displayKey: true, displayVariants: true },
    });
    if (!asset) throw new NotFoundError('Image', assetId);

    if (!image) {
      await this.db.mediaAsset.update({ where: { id: assetId }, data: { displayKey: null, displayVariants: Prisma.DbNull, editedAt: null } });
      return;
    }
    const info = await inspectImage(image.data);
    const base = asset.storageKey.replace(/\.[a-z]+$/, '') + '_edit';
    const displayKey = `${base}.${EXTENSION_BY_FORMAT[info.format]}`;
    const variants = variantKeys(base);
    // Same keys on every save: objects are overwritten, so cached URLs must be dropped.
    await this.storeWithVariants(displayKey, variants, image.data, info.mimeType, REVALIDATE);
    await this.urls?.forget([displayKey, ...Object.values(variants)]);
    await this.db.mediaAsset.update({
      where: { id: assetId },
      data: { displayKey, displayVariants: variants, editedAt: new Date() },
    });
  }

  private async storeWithVariants(key: string, variants: MediaVariants, data: Buffer, mimeType: string, cacheControl: string) {
    const thumbnails = await Promise.all(MEDIA_VARIANT_SIZES.map((size) => createThumbnail(data, size)));
    await Promise.all([
      this.storage.putObject(key, data, { contentType: mimeType, cacheControl }),
      ...MEDIA_VARIANT_SIZES.map((size, i) =>
        this.storage.putObject(variants[`${size}`], thumbnails[i]!, { contentType: 'image/webp', cacheControl }),
      ),
    ]);
  }
}
