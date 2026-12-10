import { Writable } from 'node:stream';
import { NotFoundError } from '@ellie/core';
import {
  DEFAULT_URL_TTL_SECONDS,
  type PutObjectOptions,
  type SignedUrl,
  type StoragePort,
  type StoredObjectInfo,
} from './storage-port';

/** Test double: keeps objects in memory. Never used in production. */
export class InMemoryStorage implements StoragePort {
  readonly objects = new Map<string, { body: Buffer; options: PutObjectOptions }>();

  async putObject(key: string, body: Buffer, options: PutObjectOptions): Promise<void> {
    this.objects.set(key, { body: Buffer.from(body), options });
  }

  openWriteStream(key: string, options: PutObjectOptions): NodeJS.WritableStream {
    const chunks: Buffer[] = [];
    return new Writable({
      write: (chunk: Buffer, _encoding, done) => {
        chunks.push(Buffer.from(chunk));
        done();
      },
      final: (done) => {
        this.objects.set(key, { body: Buffer.concat(chunks), options });
        done();
      },
    });
  }

  async getObject(key: string): Promise<Buffer> {
    const entry = this.objects.get(key);
    if (!entry) throw new NotFoundError('Object', key);
    return Buffer.from(entry.body);
  }

  async exists(key: string): Promise<boolean> {
    return this.objects.has(key);
  }

  async deleteObject(key: string): Promise<void> {
    this.objects.delete(key);
  }

  async *listObjects(prefix: string): AsyncIterable<StoredObjectInfo[]> {
    yield [...this.objects.entries()].filter(([key]) => key.startsWith(prefix)).map(([key, { body }]) => ({ key, sizeBytes: body.length }));
  }

  async createUploadUrl(key: string, contentType: string, expiresInSeconds = DEFAULT_URL_TTL_SECONDS): Promise<SignedUrl> {
    return this.url(key, 'PUT', expiresInSeconds, { 'Content-Type': contentType });
  }

  async createDownloadUrl(key: string, options?: { expiresInSeconds?: number }): Promise<SignedUrl> {
    return this.url(key, 'GET', options?.expiresInSeconds ?? DEFAULT_URL_TTL_SECONDS, {});
  }

  private url(key: string, method: SignedUrl['method'], ttl: number, headers: Record<string, string>): SignedUrl {
    return { url: `memory://${key}`, method, expiresAt: new Date(Date.now() + ttl * 1000), headers };
  }
}
