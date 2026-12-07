/**
 * Fills the extension manifest's __APP__ placeholders for one Ellie environment (pure). Keep in
 * step with apps/extension/manifest.mjs (the same rule for "Load unpacked" builds).
 */
export function fillManifest(manifest: unknown, appUrl: string): unknown {
  const url = new URL(appUrl);
  // Match patterns ignore the port: http://localhost/* covers localhost:3000.
  const app = `${url.protocol}//${url.hostname}`;
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  const fill = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.flatMap((v) => (v === '__DEV_STORAGE__' ? (local ? ['http://localhost/*', 'http://127.0.0.1/*'] : []) : [fill(v)]))
      : value && typeof value === 'object'
        ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fill(v)]))
        : typeof value === 'string'
          ? value.replaceAll('__APP__', app)
          : value;
  return fill(manifest);
}
