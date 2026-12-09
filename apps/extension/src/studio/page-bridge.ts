// Runs in TikTok Studio's own page (manifest "world": "MAIN"), next to the content script. It only
// READS TikTok's React state for the photos and writes it onto the photo items as attributes;
// it never clicks, types or sends anything.
import { markPhotoAssets } from './photo-asset';

const INTERVAL_MS = 400;
setInterval(() => {
  try {
    markPhotoAssets();
  } catch {
    // A page change mid-read: the next tick tries again.
  }
}, INTERVAL_MS);
