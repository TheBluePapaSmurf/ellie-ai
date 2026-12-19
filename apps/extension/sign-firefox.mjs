/* global URL */
// `pnpm extension:sign-firefox --app-url=https://app.example.com`
//
// Firefox only installs add-ons that Mozilla signed. This fills the Firefox build (dist/firefox/
// template, run `pnpm extension:build` first) in for ONE environment and has Mozilla sign it as an
// UNLISTED add-on (not on addons.mozilla.org's public listing; Mozilla's automatic review only).
// The signed .xpi goes to signed/firefox/ellie-extension-<version>-<host>.xpi: commit it, the API
// then hands it out to Firefox users of that environment (it can't be changed after signing).
//
// Needs AMO API keys of the Ellie developer account (addons.mozilla.org → Tools → Manage API Keys)
// in .env: AMO_JWT_ISSUER and AMO_JWT_SECRET. Every signing needs a NEW extension version
// (package.json): Mozilla refuses a version it has signed before. See docs/DEPLOY.md.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fillManifest } from './manifest.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const template = path.join(here, 'dist', 'firefox', 'template');
const signedDir = path.join(here, 'signed', 'firefox');

const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const appUrl = arg('app-url');
if (!appUrl || !/^https?:\/\//.test(appUrl)) fail('Name the environment: --app-url=https://app.example.com');
const { AMO_JWT_ISSUER: key, AMO_JWT_SECRET: secret } = process.env;
if (!key || !secret) fail('Set AMO_JWT_ISSUER and AMO_JWT_SECRET (addons.mozilla.org → Tools → Manage API Keys) in .env.');
if (!existsSync(path.join(template, 'manifest.json'))) fail('No Firefox build: run `pnpm extension:build` first.');

const manifest = JSON.parse(readFileSync(path.join(template, 'manifest.json'), 'utf8'));
// Keep in step with signedXpiName in modules/post-scheduler/server/extension-package.ts.
const target = path.join(signedDir, `ellie-extension-${manifest.version}-${new URL(appUrl).hostname}.xpi`);
if (existsSync(target)) fail(`${path.relative(here, target)} already exists: raise the version in package.json to sign again.`);

const work = mkdtempSync(path.join(os.tmpdir(), 'ellie-firefox-'));
const source = path.join(work, 'source');
const artifacts = path.join(work, 'artifacts');
try {
  cpSync(template, source, { recursive: true });
  writeFileSync(path.join(source, 'manifest.json'), `${JSON.stringify(fillManifest(manifest, appUrl), null, 2)}\n`);
  writeFileSync(path.join(source, 'config.json'), `${JSON.stringify({ appUrl })}\n`);
  console.log(`[firefox] signing ${manifest.version} for ${appUrl} (unlisted; Mozilla's check takes a few minutes)…`);
  // Keys go through the environment, never the command line (visible in the process list).
  execFileSync(
    process.platform === 'win32' ? 'npx.cmd' : 'npx',
    ['--yes', 'web-ext@8', 'sign', '--channel=unlisted', `--source-dir=${source}`, `--artifacts-dir=${artifacts}`],
    { stdio: 'inherit', shell: process.platform === 'win32', env: { ...process.env, WEB_EXT_API_KEY: key, WEB_EXT_API_SECRET: secret } },
  );
  const xpi = readdirSync(artifacts).find((f) => f.endsWith('.xpi'));
  if (!xpi) fail('Mozilla returned no signed .xpi (see the messages above).');
  mkdirSync(signedDir, { recursive: true });
  cpSync(path.join(artifacts, xpi), target);
  console.log(`[firefox] signed: ${path.relative(here, target)} (commit it; the API serves it to Firefox users of ${appUrl})`);
} finally {
  rmSync(work, { recursive: true, force: true });
}

function fail(message) {
  console.error(message);
  process.exit(1);
}
