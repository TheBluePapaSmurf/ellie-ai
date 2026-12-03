import { ValidationError, newId } from '@ellie/core';
import { IngestError, ingestUploadedImage, type IngestProblem } from '@ellie/imaging';
import type { StoragePort } from '@ellie/storage';
import { MAX_IMAGE_BYTES } from '../contracts';
import { productImageKeys } from '../domain/image-plan';
import type { ProductImageRecord } from '../domain/ports';

/** Wording for upload problems (the shared ingest step reports codes). */
const PROBLEMS: Record<IngestProblem, string> = {
  missing: 'A photo upload has expired or is missing. Add the photo again.',
  'too-large': 'Images can be at most 10 MB',
  unsupported: 'Use a JPG, PNG or WebP image',
  'too-small': 'Use a larger photo',
};

/** Turns a raw upload into a product image (original + 512px thumbnail) via the shared ingest step. */
export class ProductImageIngestor {
  constructor(private readonly storage: StoragePort) {}

  async ingest(uploadKey: string, owner: { userId: string; productId: string }, position: number): Promise<ProductImageRecord> {
    const id = newId();
    const image = await ingestUploadedImage(this.storage, uploadKey, {
      maxBytes: MAX_IMAGE_BYTES,
      keys: (extension) => productImageKeys(owner.userId, owner.productId, id, extension),
    }).catch((error: unknown) => {
      throw error instanceof IngestError ? new ValidationError(PROBLEMS[error.problem]) : error;
    });
    const { sha256: _sha256, ...stored } = image;
    return { id, position, ...stored };
  }
}
