import { Storage, type Bucket } from '@google-cloud/storage';
import { OAuth2Client } from 'google-auth-library';

function emulatorAuthClient(): OAuth2Client {
  const client = new OAuth2Client();
  client.setCredentials({ access_token: 'local-emulator', expiry_date: Date.now() + 365 * 24 * 3600 * 1000 });
  return client;
}
import {
  DEFAULT_URL_TTL_SECONDS,
  type PutObjectOptions,
  type SignedUrl,
  type StoragePort,
  type StoredObjectInfo,
} from './storage-port';

export interface GcsStorageOptions {
  bucket: string;
  projectId?: string;
  /**
   * fake-gcs-server endpoint for local development (e.g. http://localhost:4443).
   * The emulator does not verify signatures, so "signed" URLs are plain object URLs there.
   */
  emulatorHost?: string;
}

export class GcsStorage implements StoragePort {
  private readonly bucket: Bucket;
  private readonly emulatorHost?: string;

  constructor(private readonly options: GcsStorageOptions) {
    this.emulatorHost = options.emulatorHost?.replace(/\/+$/, '');
    const storage = this.emulatorHost
      ? new Storage({
          projectId: options.projectId || 'local',
          apiEndpoint: this.emulatorHost,
          // The emulator ignores auth, but the SDK always authenticates: hand it a static dummy token.
          authClient: emulatorAuthClient(),
        })
      : // Production: Application Default Credentials (Cloud Run service account).
        new Storage({ projectId: options.projectId || undefined });
    this.bucket = storage.bucket(options.bucket);
  }

  async putObject(key: string, body: Buffer, options: PutObjectOptions): Promise<void> {
    await this.bucket.file(key).save(body, {
      resumable: false,
      contentType: options.contentType,
      metadata: { cacheControl: options.cacheControl, metadata: options.metadata },
    });
  }

  openWriteStream(key: string, options: PutObjectOptions): NodeJS.WritableStream {
    return this.bucket.file(key).createWriteStream({
      resumable: false,
      contentType: options.contentType,
      metadata: { cacheControl: options.cacheControl, metadata: options.metadata },
    });
  }

  async getObject(key: string): Promise<Buffer> {
    const [contents] = await this.bucket.file(key).download();
    return contents;
  }

  async exists(key: string): Promise<boolean> {
    const [exists] = await this.bucket.file(key).exists();
    return exists;
  }

  async deleteObject(key: string): Promise<void> {
    await this.bucket.file(key).delete({ ignoreNotFound: true });
  }

  async *listObjects(prefix: string): AsyncIterable<StoredObjectInfo[]> {
    let pageToken: string | undefined;
    do {
      const [files, next] = await this.bucket.getFiles({ prefix, autoPaginate: false, maxResults: 1000, pageToken, fields: 'items(name,size),nextPageToken' });
      yield files.map((f) => ({ key: f.name, sizeBytes: Number(f.metadata.size ?? 0) }));
      pageToken = (next as { pageToken?: string } | null)?.pageToken;
    } while (pageToken);
  }

  async createUploadUrl(
    key: string,
    contentType: string,
    expiresInSeconds = DEFAULT_URL_TTL_SECONDS,
  ): Promise<SignedUrl> {
    const expiresAt = new Date(Date.now() + expiresInSeconds * 1000);
    const headers = { 'Content-Type': contentType };
    if (this.emulatorHost) {
      return { url: this.emulatorUploadUrl(key), method: 'POST', expiresAt, headers };
    }
    const [url] = await this.bucket.file(key).getSignedUrl({
      version: 'v4',
      action: 'write',
      expires: expiresAt,
      contentType,
    });
    return { url, method: 'PUT', expiresAt, headers };
  }

  async createDownloadUrl(
    key: string,
    { expiresInSeconds = DEFAULT_URL_TTL_SECONDS, downloadFilename }: { expiresInSeconds?: number; downloadFilename?: string } = {},
  ): Promise<SignedUrl> {
    const expiresAt = new Date(Date.now() + expiresInSeconds * 1000);
    if (this.emulatorHost) {
      return { url: this.emulatorObjectUrl(key), method: 'GET', expiresAt, headers: {} };
    }
    const [url] = await this.bucket.file(key).getSignedUrl({
      version: 'v4',
      action: 'read',
      expires: expiresAt,
      ...(downloadFilename
        ? { responseDisposition: `attachment; filename="${downloadFilename.replace(/"/g, '')}"` }
        : {}),
    });
    return { url, method: 'GET', expiresAt, headers: {} };
  }

  private emulatorObjectUrl(key: string): string {
    return `${this.emulatorHost}/${this.options.bucket}/${key.split('/').map(encodeURIComponent).join('/')}`;
  }

  /** fake-gcs-server has no signed PUT; it accepts a simple media upload via POST. */
  private emulatorUploadUrl(key: string): string {
    return `${this.emulatorHost}/upload/storage/v1/b/${this.options.bucket}/o?uploadType=media&name=${encodeURIComponent(key)}`;
  }
}
