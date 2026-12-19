import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FIREFOX_ADDON_ID, fillManifest, firefoxManifest } from '../manifest.mjs';

const chrome = JSON.parse(readFileSync(path.join(__dirname, '../static/manifest.json'), 'utf8')) as Record<string, unknown>;

describe('Firefox manifest', () => {
  const firefox = firefoxManifest(chrome) as {
    background: unknown;
    permissions: string[];
    description: string;
    content_scripts: { world?: string }[];
    browser_specific_settings: { gecko: { id: string; strict_min_version: string; data_collection_permissions: { required: string[] } } };
  };

  it('runs an event page instead of a service worker', () => {
    expect(firefox.background).toEqual({ scripts: ['background.js'] });
  });

  it('drops the debugger permission Firefox does not have, keeps the rest', () => {
    expect(chrome.permissions).toContain('debugger');
    expect(firefox.permissions).toEqual((chrome.permissions as string[]).filter((p) => p !== 'debugger'));
  });

  it('carries a fixed add-on id, Firefox 128+ (MAIN-world content scripts) and its data declaration', () => {
    const gecko = firefox.browser_specific_settings.gecko;
    expect(gecko.id).toBe(FIREFOX_ADDON_ID);
    expect(gecko.strict_min_version).toBe('128.0');
    expect(gecko.data_collection_permissions.required.length).toBeGreaterThan(0);
    expect(firefox.content_scripts.some((s) => s.world === 'MAIN')).toBe(true);
    expect(firefox.description).toContain('Firefox');
  });

  it('is filled in per environment like Chrome’s', () => {
    const filled = JSON.stringify(fillManifest(firefox, 'https://app.example.com'));
    expect(filled).not.toContain('__APP__');
    expect(filled).toContain('https://app.example.com/extension/connect*');
  });
});
