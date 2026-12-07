import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { ZipArchive } from 'archiver';
import type { StoragePort } from '@ellie/storage';
import { fillManifest } from '../domain/extension-manifest';

export interface ExtensionDownload {
  version: string;
  url: string;
  fileName: string;
}

/** Download links last a few minutes; the zip itself stays (content-hashed key). */
const LINK_SECONDS = 10 * 60;

/**
 * The Chrome extension as a zip for this environment: the build's template (apps/extension/dist/
 * template) with this APP_URL filled in. Stored once per content hash, handed out by signed URL.
 */
export class ExtensionPackager {
  constructor(
    private readonly storage: StoragePort,
    private readonly options: { templateDir: string; appUrl: string },
  ) {}

  /** null when the extension hasn't been built on this server. */
  async download(): Promise<ExtensionDownload | null> {
    const files = this.files();
    if (!files) return null;
    const hash = createHash('sha256');
    for (const file of files) hash.update(file.name).update(file.data);
    const version = (JSON.parse(files.find((f) => f.name === 'manifest.json')!.data.toString('utf8')) as { version: string }).version;
    const fileName = `ellie-extension-${version}.zip`;
    const key = `extension/ellie-extension-${version}-${hash.digest('hex').slice(0, 16)}.zip`;

    if (!(await this.storage.exists(key))) {
      const archive = new ZipArchive({ zlib: { level: 9 } });
      const upload = pipeline(archive, this.storage.openWriteStream(key, { contentType: 'application/zip' }));
      for (const file of files) archive.append(file.data, { name: `ellie-extension/${file.name}` });
      await archive.finalize();
      await upload;
    }
    const link = await this.storage.createDownloadUrl(key, { expiresInSeconds: LINK_SECONDS, downloadFilename: fileName });
    return { version, url: link.url, fileName };
  }

  /** The template's files with the manifest and config filled in for this environment. */
  private files(): { name: string; data: Buffer }[] | null {
    const dir = this.options.templateDir;
    let names: string[];
    try {
      names = listFiles(dir);
    } catch {
      return null;
    }
    if (!names.includes('manifest.json')) return null;
    const files = names
      .filter((name) => name !== 'config.json')
      .map((name) => {
        const data = readFileSync(path.join(dir, name));
        if (name !== 'manifest.json') return { name, data };
        const filled = fillManifest(JSON.parse(data.toString('utf8')), this.options.appUrl);
        return { name, data: Buffer.from(`${JSON.stringify(filled, null, 2)}\n`) };
      });
    files.push({ name: 'config.json', data: Buffer.from(`${JSON.stringify({ appUrl: this.options.appUrl })}\n`) });
    return files.sort((a, b) => a.name.localeCompare(b.name));
  }
}

function listFiles(dir: string, prefix = ''): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry);
    const name = prefix ? `${prefix}/${entry}` : entry;
    return statSync(full).isDirectory() ? listFiles(full, name) : [name];
  });
}
