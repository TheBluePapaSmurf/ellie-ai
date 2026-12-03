import { createHash } from 'node:crypto';
import { EXTENSION_BY_FORMAT, UnsupportedImageError, createThumbnail, inspectImage } from './image';

/** The storage calls ingesting needs (structural, so this package doesn't depend on a storage implementation). */
export interface IngestStorage {
  getObject(key: string): Promise<Buffer>;
  putObject(key: string, data: Buffer, options: { contentType: string; cacheControl?: string }): Promise<unknown>;
}

export type IngestProblem = 'missing' | 'too-large' | 'unsupported' | 'too-small';

/** Why an upload can't be used; callers turn the code into their own wording. */
export class IngestError extends Error {
  constructor(readonly problem: IngestProblem) {
    super(`Upload rejected: ${problem}`);
  }
}

export interface IngestedImage {
  storageKey: string;
  thumbKey: string;
  contentType: string;
  width: number;
  height: number;
  sizeBytes: number;
  /** Content hash, e.g. to refuse the same photo twice. */
  sha256: string;
}

const IMMUTABLE = 'public, max-age=31536000, immutable';

/**
 * Turns a raw browser upload into a stored image: reads it, verifies the real type from its bytes
 * (never the client's MIME type), checks size limits, stores the original under its final key and
 * a 512px WebP thumbnail for grids.
 */
export async function ingestUploadedImage(
  storage: IngestStorage,
  uploadKey: string,
  options: { maxBytes: number; minShortSide?: number; keys: (extension: string) => { original: string; thumb: string } },
): Promise<IngestedImage> {
  const data = await storage.getObject(uploadKey).catch(() => {
    throw new IngestError('missing');
  });
  if (data.length > options.maxBytes) throw new IngestError('too-large');
  const info = await inspectImage(data).catch((error: unknown) => {
    if (error instanceof UnsupportedImageError) throw new IngestError('unsupported');
    throw error;
  });
  if (options.minShortSide && Math.min(info.width, info.height) < options.minShortSide) throw new IngestError('too-small');

  const keys = options.keys(EXTENSION_BY_FORMAT[info.format]);
  const thumbnail = await createThumbnail(data, 512);
  await Promise.all([
    storage.putObject(keys.original, data, { contentType: info.mimeType, cacheControl: IMMUTABLE }),
    storage.putObject(keys.thumb, thumbnail, { contentType: 'image/webp', cacheControl: IMMUTABLE }),
  ]);
  return {
    storageKey: keys.original,
    thumbKey: keys.thumb,
    contentType: info.mimeType,
    width: info.width,
    height: info.height,
    sizeBytes: info.sizeBytes,
    sha256: createHash('sha256').update(data).digest('hex'),
  };
}
