import { STUDIO } from './selectors';

/**
 * TikTok keeps each photo's upload state in React, not in the DOM: the photo item's props hold
 * `asset: { status: 'success', uri: 'tos-…' }` (captured 2026-12-09 on a fresh upload; `data-id` stays
 * `file_…`). A content script can't see React (isolated world), so `page-bridge.ts` runs IN the page
 * and copies these two values onto the item as attributes. VERIFY when TikTok changes the form.
 */
export interface PhotoAsset {
  status: string;
  uri: string;
}

const MAX_DEPTH = 10;

/** The asset props of a photo item's React component, or null (no React data / not found). */
export function readPhotoAsset(element: Element): PhotoAsset | null {
  const key = Object.keys(element).find((k) => k.startsWith('__reactFiber'));
  let fiber = key ? (element as unknown as Record<string, unknown>)[key] : null;
  for (let depth = 0; fiber && typeof fiber === 'object' && depth < MAX_DEPTH; depth++) {
    const props = (fiber as { memoizedProps?: { asset?: unknown } }).memoizedProps;
    const asset = props?.asset;
    if (asset && typeof asset === 'object') {
      const { status, uri } = asset as { status?: unknown; uri?: unknown };
      return { status: typeof status === 'string' ? status : '', uri: typeof uri === 'string' ? uri : '' };
    }
    fiber = (fiber as { return?: unknown }).return;
  }
  return null;
}

/** Copies every photo item's asset state onto the item (`STUDIO.photoStatusAttr` / `photoUriAttr`). */
export function markPhotoAssets(root: ParentNode = document): void {
  for (const item of Array.from(root.querySelectorAll(STUDIO.photoItem))) {
    const asset = readPhotoAsset(item);
    if (!asset) continue;
    if (item.getAttribute(STUDIO.photoStatusAttr) !== asset.status) item.setAttribute(STUDIO.photoStatusAttr, asset.status);
    if (item.getAttribute(STUDIO.photoUriAttr) !== asset.uri) item.setAttribute(STUDIO.photoUriAttr, asset.uri);
  }
}

/** A photo state TikTok reports as failed. */
export function isFailedStatus(status: string): boolean {
  return /fail|error/i.test(status);
}
