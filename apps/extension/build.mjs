// Bundles the extension for Chrome and Firefox (one code base; `__BROWSER__` tells them apart).
// Per browser two outputs:
//   dist/<browser>/template  manifest with __APP__ placeholders; the API fills in its APP_URL when a
//                            user downloads it (one build serves every environment)
//   dist/<browser>/unpacked  filled in for EXTENSION_APP_URL (default http://localhost:3000):
//                            Chrome "Load unpacked", Firefox about:debugging → "Load Temporary Add-on"
import { build } from 'esbuild';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fillManifest, firefoxManifest } from './manifest.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(here, 'dist');
const pkg = JSON.parse(readFileSync(path.join(here, 'package.json'), 'utf8'));
const appUrl = process.env.EXTENSION_APP_URL ?? 'http://localhost:3000';

rmSync(dist, { recursive: true, force: true });

for (const browser of ['chrome', 'firefox']) {
  const template = path.join(dist, browser, 'template');
  const unpacked = path.join(dist, browser, 'unpacked');
  mkdirSync(template, { recursive: true });
  await build({
    entryPoints: {
      background: 'src/background.ts',
      studio: 'src/studio/content.ts',
      'studio-bridge': 'src/studio/page-bridge.ts',
      connect: 'src/connect.ts',
      popup: 'src/popup.ts',
    },
    absWorkingDir: here,
    outdir: template,
    bundle: true,
    format: 'iife',
    target: browser === 'chrome' ? 'chrome120' : 'firefox128',
    define: { __BROWSER__: JSON.stringify(browser) },
    logLevel: 'warning',
  });
  cpSync(path.join(here, 'static'), template, { recursive: true });
  const chrome = JSON.parse(readFileSync(path.join(template, 'manifest.json'), 'utf8'));
  const manifest = { ...(browser === 'firefox' ? firefoxManifest(chrome) : chrome), version: pkg.version };
  writeFileSync(path.join(template, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

  cpSync(template, unpacked, { recursive: true });
  writeFileSync(path.join(unpacked, 'manifest.json'), `${JSON.stringify(fillManifest(manifest, appUrl), null, 2)}\n`);
  writeFileSync(path.join(unpacked, 'config.json'), `${JSON.stringify({ appUrl })}\n`);
}
console.log(`[extension] ${pkg.version}: dist/{chrome,firefox}/template (downloads) and dist/{chrome,firefox}/unpacked (${appUrl})`);
