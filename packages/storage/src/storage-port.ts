/**
 * Object storage port. Domain/application code depends on this interface only; adapters
 * (GCS, in-memory) are injected. Clients upload/download directly via signed URLs, so file bytes
 * never pass through the API process.
 */
export interface SignedUrl {
  readonly url: string;
  /** HTTP method the client must use (GCS signed uploads: PUT; local emulator: POST). */
  readonly method: 'GET' | 'PUT' | 'POST';
  readonly expiresAt: Date;
  /** Headers the client must send with the request (e.g. Content-Type for uploads). */
  readonly headers: Record<string, string>;
}

export interface PutObjectOptions {
  contentType: string;
  /** Long cache for immutable, content-addressed objects (thumbnails, renders). */
  cacheControl?: string;
  metadata?: Record<string, string>;
}

/** An object's key and size in bytes. */
export interface StoredObjectInfo {
  key: string;
  sizeBytes: number;
}

export interface StoragePort {
  putObject(key: string, body: Buffer, options: PutObjectOptions): Promise<void>;
  /** Streaming upload for large objects (e.g. zip exports) without buffering them in memory. */
  openWriteStream(key: string, options: PutObjectOptions): NodeJS.WritableStream;
  getObject(key: string): Promise<Buffer>;
  exists(key: string): Promise<boolean>;
  deleteObject(key: string): Promise<void>;
  /**
   * Every object under `prefix` with its size, page by page (metadata only, never the bytes).
   * Used for the nightly storage count per user.
   */
  listObjects(prefix: string): AsyncIterable<StoredObjectInfo[]>;
  createUploadUrl(key: string, contentType: string, expiresInSeconds?: number): Promise<SignedUrl>;
  createDownloadUrl(
    key: string,
    options?: { expiresInSeconds?: number; downloadFilename?: string },
  ): Promise<SignedUrl>;
}

export const DEFAULT_URL_TTL_SECONDS = 15 * 60;

/**
 * Builds a storage key. Keys are deterministic per entity (e.g. generation item id), so a retried
 * upload overwrites instead of creating a duplicate object.
 */
export function storageKey(...segments: string[]): string {
  return segments
    .map((s) => s.replace(/^\/+|\/+$/g, ''))
    .filter(Boolean)
    .join('/');
}
