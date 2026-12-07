/* global URL */
// Fills the manifest's __APP__ placeholders for one Ellie environment. Keep in step with
// modules/post-scheduler/domain/extension-manifest.ts (the API's copy for the admin download).
export function fillManifest(manifest, appUrl) {
  const url = new URL(appUrl);
  // Match patterns ignore the port: http://localhost/* covers localhost:3000.
  const app = `${url.protocol}//${url.hostname}`;
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  const fill = (value) =>
    Array.isArray(value)
      ? value.flatMap((v) => (v === '__DEV_STORAGE__' ? (local ? ['http://localhost/*', 'http://127.0.0.1/*'] : []) : [fill(v)]))
      : value && typeof value === 'object'
        ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fill(v)]))
        : typeof value === 'string'
          ? value.replaceAll('__APP__', app)
          : value;
  return fill(manifest);
}
