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

/** Firefox's add-on id: stable forever (AMO signs per id; changing it = a new add-on for users). */
export const FIREFOX_ADDON_ID = 'tiktok-scheduler@ellie-app';

/**
 * The Chrome manifest turned into Firefox's (MV3, Firefox ≥ 128 for MAIN-world content scripts):
 * an event page instead of a service worker, no `debugger` permission (Firefox has no
 * chrome.debugger; the Studio tab gets its own window instead, see awake.ts) and the gecko id.
 */
export function firefoxManifest(manifest) {
  const { background, permissions, ...rest } = manifest;
  return {
    ...rest,
    description: rest.description.replace('Chrome', 'Firefox'),
    permissions: permissions.filter((p) => p !== 'debugger'),
    background: { scripts: [background.service_worker] },
    browser_specific_settings: {
      gecko: {
        id: FIREFOX_ADDON_ID,
        strict_min_version: '128.0',
        // Sent to the user's own Ellie account: the TikTok handle and showcase products it reads.
        data_collection_permissions: { required: ['personallyIdentifyingInfo', 'websiteContent'] },
      },
    },
  };
}
