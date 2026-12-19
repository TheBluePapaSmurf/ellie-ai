import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { ZipArchive } from 'archiver';
import type { StoragePort } from '@ellie/storage';
import type { ExtensionBrowser } from '../contracts/extension';
import { fillManifest } from '../domain/extension-manifest';

export interface ExtensionDownload {
  version: string;
  url: string;
  fileName: string;
  signed: boolean;
}

export interface ExtensionPackagerOptions {
  /** apps/extension/dist: holds `<browser>/template` per browser (pnpm extension:build). */
  distDir: string;
  /** apps/extension/signed/firefox: Mozilla-signed .xpi files (pnpm extension:sign-firefox, committed). */
  signedFirefoxDir: string;
  appUrl: string;
}

/** Download links last a few minutes; the file itself stays (content-hashed key). */
const LINK_SECONDS = 10 * 60;

/** The signed .xpi of one version for one environment (the manifest's match patterns name its host). */
export function signedXpiName(version: string, appUrl: string): string {
  return `ellie-extension-${version}-${new URL(appUrl).hostname}.xpi`;
}

/**
 * The extension for this environment. Chrome: the build's template with this APP_URL filled in, as
 * a zip (Load unpacked). Firefox: the Mozilla-signed .xpi made for this environment and version when
 * there is one (it can't be changed after signing, so it's never re-packed), else the same zip as
 * Chrome's (Firefox loads it only temporarily, via about:debugging). Stored once per content hash,
 * handed out by signed URL.
 */
export class ExtensionPackager {
  constructor(
    private readonly storage: StoragePort,
    private readonly options: ExtensionPackagerOptions,
  ) {}

  /** null when the extension hasn't been built on this server. */
  async download(browser: ExtensionBrowser = 'chrome'): Promise<ExtensionDownload | null> {
    const files = this.files(browser);
    if (!files) return null;
    const version = (JSON.parse(files.find((f) => f.name === 'manifest.json')!.data.toString('utf8')) as { version: string }).version;

    if (browser === 'firefox') {
      const signed = path.join(this.options.signedFirefoxDir, signedXpiName(version, this.options.appUrl));
      if (existsSync(signed)) {
        const data = readFileSync(signed);
        const key = `extension/ellie-extension-firefox-${version}-${sha(data)}.xpi`;
        if (!(await this.storage.exists(key))) await this.storage.putObject(key, data, { contentType: 'application/x-xpinstall' });
        // No download file name: Firefox then offers to install the .xpi instead of saving it.
        const link = await this.storage.createDownloadUrl(key, { expiresInSeconds: LINK_SECONDS });
        return { version, url: link.url, fileName: `ellie-extension-${version}.xpi`, signed: true };
      }
    }

    const hash = createHash('sha256');
    for (const file of files) hash.update(file.name).update(file.data);
    const fileName = `ellie-extension-${browser === 'firefox' ? 'firefox-' : ''}${version}.zip`;
    const key = `extension/ellie-extension-${browser}-${version}-${hash.digest('hex').slice(0, 16)}.zip`;
    if (!(await this.storage.exists(key))) {
      const archive = new ZipArchive({ zlib: { level: 9 } });
      const upload = pipeline(archive, this.storage.openWriteStream(key, { contentType: 'application/zip' }));
      // Chrome wants a folder to "Load unpacked"; Firefox's about:debugging loads the zip itself
      // and needs manifest.json at its root.
      const prefix = browser === 'chrome' ? 'ellie-extension/' : '';
      for (const file of files) archive.append(file.data, { name: `${prefix}${file.name}` });
      await archive.finalize();
      await upload;
    }
    const link = await this.storage.createDownloadUrl(key, { expiresInSeconds: LINK_SECONDS, downloadFilename: fileName });
    return { version, url: link.url, fileName, signed: false };
  }

  /** The template's files with the manifest and config filled in for this environment. */
  private files(browser: ExtensionBrowser): { name: string; data: Buffer }[] | null {
    const dir = path.join(this.options.distDir, browser, 'template');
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

function sha(data: Buffer): string {
  return createHash('sha256').update(data).digest('hex').slice(0, 16);
}

function listFiles(dir: string, prefix = ''): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry);
    const name = prefix ? `${prefix}/${entry}` : entry;
    return statSync(full).isDirectory() ? listFiles(full, name) : [name];
  });
}
