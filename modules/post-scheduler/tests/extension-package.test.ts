import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { InMemoryStorage } from '@ellie/storage';
import { extensionBrowserFor } from '../contracts';
import { ExtensionPackager, signedXpiName } from '../server';

describe('extension download per browser', () => {
  let root: string;
  let storage: InMemoryStorage;
  let packager: ExtensionPackager;

  const template = (browser: string) => {
    const dir = path.join(root, 'dist', browser, 'template');
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ version: '0.7.0', host_permissions: ['__APP__/*'] }));
    writeFileSync(path.join(dir, 'background.js'), `// ${browser}`);
  };

  beforeEach(() => {
    root = mkdtempSync(path.join(os.tmpdir(), 'ellie-ext-'));
    storage = new InMemoryStorage();
    packager = new ExtensionPackager(storage, {
      distDir: path.join(root, 'dist'),
      signedFirefoxDir: path.join(root, 'signed'),
      appUrl: 'https://app.example.com',
    });
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('is null when that browser was not built', async () => {
    template('chrome');
    expect(await packager.download('firefox')).toBeNull();
    expect(await packager.download('chrome')).toMatchObject({ version: '0.7.0', fileName: 'ellie-extension-0.7.0.zip', signed: false });
  });

  it('gives Firefox the zip when no signed add-on exists for this environment', async () => {
    template('firefox');
    expect(await packager.download('firefox')).toMatchObject({ fileName: 'ellie-extension-firefox-0.7.0.zip', signed: false });
  });

  it('gives Firefox the signed .xpi of this version and host as is', async () => {
    template('firefox');
    mkdirSync(path.join(root, 'signed'));
    writeFileSync(path.join(root, 'signed', signedXpiName('0.7.0', 'https://other.example.com')), 'other');
    expect((await packager.download('firefox'))?.signed).toBe(false);
    writeFileSync(path.join(root, 'signed', signedXpiName('0.7.0', 'https://app.example.com')), 'signed-bytes');
    const download = await packager.download('firefox');
    expect(download).toMatchObject({ fileName: 'ellie-extension-0.7.0.xpi', signed: true });
    const key = download!.url.replace('memory://', '');
    expect((await storage.getObject(key)).toString()).toBe('signed-bytes');
  });

  it('picks Firefox for Firefox user agents only', () => {
    expect(extensionBrowserFor('Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:146.0) Gecko/20100101 Firefox/146.0')).toBe('firefox');
    expect(extensionBrowserFor('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36')).toBe('chrome');
    expect(extensionBrowserFor('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0')).toBe('chrome');
  });
});
