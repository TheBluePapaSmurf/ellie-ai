// Types for manifest.mjs (plain JS so build.mjs runs without a compiler), for the tests.
export function fillManifest(manifest: unknown, appUrl: string): unknown;
export const FIREFOX_ADDON_ID: string;
export function firefoxManifest(manifest: Record<string, unknown>): Record<string, unknown>;
