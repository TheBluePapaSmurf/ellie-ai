import { ValidationError, newId } from '@ellie/core';
import {
  EXTENSION_BY_FORMAT,
  UnsupportedImageError,
  createThumbnail,
  inspectImage,
} from '@ellie/imaging';
import type { StoragePort } from '@ellie/storage';
import { MAX_IMAGE_BYTES } from '../contracts';
import { productImageKeys } from '../domain/image-plan';
import type { ProductImageRecord } from '../domain/ports';

const IMMUTABLE = 'public, max-age=31536000, immutable';

/**
 * Turns a raw upload into a product image: verifies the real file type from its bytes, stores the
 * original under its final key and writes a 512px WebP thumbnail for grids.
 */
export class ProductImageIngestor {
  constructor(private readonly storage: StoragePort) {}

  async ingest(
    uploadKey: string,
    owner: { userId: string; productId: string },
    position: number,
  ): Promise<ProductImageRecord> {
    const data = await this.storage.getObject(uploadKey).catch(() => {
      throw new ValidationError('A photo upload has expired or is missing. Add the photo again.');
    });
    if (data.length > MAX_IMAGE_BYTES) throw new ValidationError('Images can be at most 10 MB');

    const info = await inspectImage(data).catch((error: unknown) => {
      if (error instanceof UnsupportedImageError) throw new ValidationError('Use a JPG, PNG or WebP image');
      throw error;
    });

    const id = newId();
    const keys = productImageKeys(owner.userId, owner.productId, id, EXTENSION_BY_FORMAT[info.format]);
    const thumbnail = await createThumbnail(data, 512);
    await Promise.all([
      this.storage.putObject(keys.original, data, { contentType: info.mimeType, cacheControl: IMMUTABLE }),
      this.storage.putObject(keys.thumb, thumbnail, { contentType: 'image/webp', cacheControl: IMMUTABLE }),
    ]);

    return {
      id,
      position,
      storageKey: keys.original,
      thumbKey: keys.thumb,
      contentType: info.mimeType,
      width: info.width,
      height: info.height,
      sizeBytes: info.sizeBytes,
    };
  }
}
