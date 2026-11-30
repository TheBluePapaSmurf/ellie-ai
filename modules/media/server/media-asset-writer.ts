import { newId } from '@ellie/core';
import type { DbClient } from '@ellie/db';
import { EXTENSION_BY_FORMAT, createThumbnail, inspectImage } from '@ellie/imaging';
import type { StoragePort } from '@ellie/storage';
import {
  MEDIA_VARIANT_SIZES,
  type GeneratedImageInput,
  type MediaAssetWriter,
  type StoredMediaAsset,
} from '../contracts';

const IMMUTABLE = 'public, max-age=31536000, immutable';

/** Stores a generated image + its WebP variants and records it as a media asset. */
export class PrismaMediaAssetWriter implements MediaAssetWriter {
  constructor(
    private readonly db: DbClient,
    private readonly storage: StoragePort,
  ) {}

  async saveGeneratedImage(input: GeneratedImageInput): Promise<StoredMediaAsset> {
    const existing = await this.db.mediaAsset.findUnique({
      where: { generationItemId: input.generationItemId },
      select: { id: true, storageKey: true, variants: true, width: true, height: true },
    });
    if (existing) return existing as StoredMediaAsset;

    const info = await inspectImage(input.image.data);
    // Deterministic keys (per item): a retry overwrites instead of creating orphans.
    const base = `users/${input.userId}/generations/${input.generationJobId}/${input.generationItemId}`;
    const storageKey = `${base}.${EXTENSION_BY_FORMAT[info.format]}`;
    const variants = Object.fromEntries(MEDIA_VARIANT_SIZES.map((size) => [`${size}`, `${base}_${size}.webp`])) as StoredMediaAsset['variants'];

    const thumbnails = await Promise.all(MEDIA_VARIANT_SIZES.map((size) => createThumbnail(input.image.data, size)));
    await Promise.all([
      this.storage.putObject(storageKey, input.image.data, { contentType: info.mimeType, cacheControl: IMMUTABLE }),
      ...MEDIA_VARIANT_SIZES.map((size, i) =>
        this.storage.putObject(variants[`${size}`], thumbnails[i]!, { contentType: 'image/webp', cacheControl: IMMUTABLE }),
      ),
    ]);

    const asset = await this.db.mediaAsset.upsert({
      where: { generationItemId: input.generationItemId },
      update: {},
      create: {
        id: newId(),
        userId: input.userId,
        source: 'generation',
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
      select: { id: true, storageKey: true, variants: true, width: true, height: true },
    });
    return asset as StoredMediaAsset;
  }
}
