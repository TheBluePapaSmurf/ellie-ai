// Bundles the extension. Two outputs:
//   dist/template  manifest with __APP__ placeholders; the API fills in its APP_URL when an admin
//                  downloads the zip (one build serves every environment)
//   dist/unpacked  filled in for EXTENSION_APP_URL (default http://localhost:3000): "Load unpacked"
import { build } from 'esbuild';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fillManifest } from './manifest.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(here, 'dist');
const template = path.join(dist, 'template');
const unpacked = path.join(dist, 'unpacked');
const pkg = JSON.parse(readFileSync(path.join(here, 'package.json'), 'utf8'));

rmSync(dist, { recursive: true, force: true });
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
  target: 'chrome120',
  logLevel: 'info',
});
cpSync(path.join(here, 'static'), template, { recursive: true });
const manifest = JSON.parse(readFileSync(path.join(template, 'manifest.json'), 'utf8'));
manifest.version = pkg.version;
writeFileSync(path.join(template, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

const appUrl = process.env.EXTENSION_APP_URL ?? 'http://localhost:3000';
cpSync(template, unpacked, { recursive: true });
writeFileSync(path.join(unpacked, 'manifest.json'), `${JSON.stringify(fillManifest(manifest, appUrl), null, 2)}\n`);
writeFileSync(path.join(unpacked, 'config.json'), `${JSON.stringify({ appUrl })}\n`);
console.log(`[extension] ${pkg.version}: dist/template (for the admin download) and dist/unpacked (${appUrl})`);
