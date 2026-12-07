import { z } from 'zod';

/** Public contract of the media module. */

export const MEDIA_VARIANT_SIZES = [256, 512, 1024] as const;
export type MediaVariantSize = (typeof MEDIA_VARIANT_SIZES)[number];
export type MediaVariants = Record<`${MediaVariantSize}`, string>;

// ---------- Browser-facing API ----------

export const ListMediaQuery = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  productId: z.uuid().optional(),
  templateId: z.string().max(60).optional(),
  period: z.enum(['7d', '30d', 'all']).default('all'),
});
export type ListMediaQuery = z.infer<typeof ListMediaQuery>;

export interface MediaAssetDto {
  id: string;
  width: number;
  height: number;
  createdAt: string;
  productId: string | null;
  templateId: string | null;
  modelKey: string | null;
  edited: boolean;
  /** 512px WebP (edited version when there is one). */
  thumbUrl: string;
  /** 1024px WebP. */
  previewUrl: string;
}

export interface MediaPageDto {
  items: MediaAssetDto[];
  nextCursor: string | null;
}

export interface MediaAssetDetailDto extends MediaAssetDto {
  /** Download links set Content-Disposition so the browser saves the file. */
  downloadUrl: string;
  originalDownloadUrl: string;
}

export const MAX_EXPORT_ASSETS = 100;
export const CreateExportInput = z.object({
  assetIds: z.array(z.uuid()).min(1, 'Select at least one image').max(MAX_EXPORT_ASSETS, `Select at most ${MAX_EXPORT_ASSETS} images`),
});
export type CreateExportInput = z.infer<typeof CreateExportInput>;

export interface MediaExportDto {
  id: string;
  status: 'queued' | 'running' | 'ready' | 'failed';
  imageCount: number;
  downloadUrl: string | null;
  error: string | null;
}

export const MAX_DELETE_ASSETS = 100;
export const DeleteMediaInput = z.object({
  assetIds: z.array(z.uuid()).min(1, 'Select at least one image').max(MAX_DELETE_ASSETS, `Select at most ${MAX_DELETE_ASSETS} images`),
});
export type DeleteMediaInput = z.infer<typeof DeleteMediaInput>;

export interface DeleteMediaResult {
  deleted: number;
}

export const MEDIA_API = '/api/media';
/** Queue / outbox topic for media jobs (zip exports, deleting stored files). */
export const MEDIA_TOPIC = 'media';

/** Payload of a media queue job. Jobs written before `type` existed are exports. */
export type MediaJob =
  | { type?: 'export'; exportId: string }
  | { type: 'purge'; userId: string; assetIds: string[] }
  /** Other modules' private files (e.g. self-avatar photos), plus avatar portraits to remove with them. */
  | { type: 'purge-objects'; userId: string; keys: string[]; avatarAssetIds?: string[] };

/**
 * Called by the worker after deleted assets' files are removed, so modules that keep data per
 * asset (e.g. the editor's text documents) can drop it. Must be idempotent.
 */
export interface MediaPurgeListener {
  onAssetsPurged(userId: string, assetIds: readonly string[]): Promise<void>;
}

// ---------- Ports for other modules ----------

export type MediaAssetKind = 'content' | 'avatar' | 'daily';

export interface GeneratedImageInput {
  userId: string;
  generationItemId: string;
  generationJobId: string;
  productId: string | null;
  templateId: string | null;
  modelKey: string | null;
  /** 'avatar' portraits and 'daily' drops (deleted after 24 hours) are kept out of the media library. */
  kind?: MediaAssetKind;
  image: { mimeType: string; data: Buffer };
}

export interface StoredMediaAsset {
  id: string;
  storageKey: string;
  /** The edited version shown instead of the original (overlay text), when there is one. */
  displayKey?: string | null;
  contentType: string;
  variants: MediaVariants;
  width: number;
  height: number;
}

/**
 * Write port (generation worker, editor). Idempotent: storage keys are deterministic per item /
 * asset and rows are upserted, so a retried job never creates duplicates.
 */
export interface MediaAssetWriter {
  saveGeneratedImage(input: GeneratedImageInput): Promise<StoredMediaAsset>;
  /** Stores (or with `null`, removes) the edited version shown instead of the original. */
  setDisplayVersion(userId: string, assetId: string, image: { mimeType: string; data: Buffer } | null): Promise<void>;
}

export const MEDIA_ASSET_WRITER = Symbol('MEDIA_ASSET_WRITER');

/** Read port for other modules (generation progress, editor): assets by id, owner-scoped. */
export interface MediaAssetReader {
  findMany(userId: string, ids: readonly string[]): Promise<StoredMediaAsset[]>;
}

export const MEDIA_ASSET_READER = Symbol('MEDIA_ASSET_READER');

/**
 * Retention port (daily drops): deletes every image of the given generation jobs the same way the
 * library does (hidden at once + purge job in one transaction). Idempotent.
 */
export interface MediaRetention {
  removeForJobs(userId: string, jobIds: readonly string[]): Promise<{ deleted: number }>;
}

export const MEDIA_RETENTION = Symbol('MEDIA_RETENTION');
