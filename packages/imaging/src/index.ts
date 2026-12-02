import sharp, { type Metadata } from 'sharp';

/** Formats we accept as input, detected from the bytes (never trusted from the client's MIME type). */
export type ImageFormat = 'jpeg' | 'png' | 'webp';

export const MIME_BY_FORMAT: Record<ImageFormat, string> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

export const EXTENSION_BY_FORMAT: Record<ImageFormat, string> = { jpeg: 'jpg', png: 'png', webp: 'webp' };

export interface ImageInfo {
  format: ImageFormat;
  mimeType: string;
  width: number;
  height: number;
  sizeBytes: number;
}

export class UnsupportedImageError extends Error {}

/** Reads real format and dimensions; rejects anything that isn't a decodable JPEG/PNG/WebP. */
export async function inspectImage(data: Buffer): Promise<ImageInfo> {
  let metadata: Metadata;
  try {
    metadata = await sharp(data).metadata();
  } catch (error) {
    throw new UnsupportedImageError('File is not a readable image', { cause: error });
  }
  const format = metadata.format as string | undefined;
  if (format !== 'jpeg' && format !== 'png' && format !== 'webp') {
    throw new UnsupportedImageError(`Unsupported image format: ${format ?? 'unknown'}`);
  }
  if (!metadata.width || !metadata.height) throw new UnsupportedImageError('Image has no dimensions');

  // EXIF orientations 5–8 swap width and height when displayed.
  const rotated = (metadata.orientation ?? 1) >= 5;
  return {
    format,
    mimeType: MIME_BY_FORMAT[format],
    width: rotated ? metadata.height : metadata.width,
    height: rotated ? metadata.width : metadata.height,
    sizeBytes: data.length,
  };
}

/**
 * WebP thumbnail that fits inside `size`×`size`, auto-rotated, metadata stripped.
 * Used for grids so originals are only loaded when actually needed.
 */
export async function createThumbnail(data: Buffer, size = 512): Promise<Buffer> {
  return sharp(data)
    .rotate()
    .resize({ width: size, height: size, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 80 })
    .toBuffer();
}
export { extractPalette, type PaletteColor } from './palette';
