/** Public contract of the media module. */

export const MEDIA_VARIANT_SIZES = [256, 512, 1024] as const;
export type MediaVariantSize = (typeof MEDIA_VARIANT_SIZES)[number];

export interface GeneratedImageInput {
  userId: string;
  generationItemId: string;
  generationJobId: string;
  productId: string | null;
  templateId: string | null;
  modelKey: string | null;
  image: { mimeType: string; data: Buffer };
}

export interface StoredMediaAsset {
  id: string;
  storageKey: string;
  variants: Record<`${MediaVariantSize}`, string>;
  width: number;
  height: number;
}

/**
 * Port used by the generation worker. Idempotent per generation item: storage keys are
 * deterministic and the row is upserted, so a retried job never creates a second asset.
 */
export interface MediaAssetWriter {
  saveGeneratedImage(input: GeneratedImageInput): Promise<StoredMediaAsset>;
}

export const MEDIA_ASSET_WRITER = Symbol('MEDIA_ASSET_WRITER');

/** Read port for other modules (generation progress, dashboard): assets by id, owner-scoped. */
export interface MediaAssetReader {
  findMany(userId: string, ids: readonly string[]): Promise<StoredMediaAsset[]>;
}

export const MEDIA_ASSET_READER = Symbol('MEDIA_ASSET_READER');
