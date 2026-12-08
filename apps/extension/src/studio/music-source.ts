/**
 * ALL knowledge of the JSON behind TikTok Studio's sound picker and its royalty-free sound library
 * ("Royaltyvrije geluiden", /tiktokstudio/sound-library). Read in the user's own signed-in Studio
 * tab, read-only: nothing on TikTok is changed by these calls.
 *
 * Captured 2026-12-08 on a Dutch account, photo post:
 * - The picker's "For you" tab loads GET /aweme/v1/music/recommend/by/video/?…&content_type=multi_photo
 *   → `music_list[]` (20 per page). Its URL carries the upload's own ids (zip_uri, creation_id), so we
 *   read the URL the page itself just loaded and ask it once more.
 * - The sound library: GET /tiktok/v1/creator/music/unlimited/playlist/list/?aid=1988 → `data.data[]`
 *   ({unlimited_playlist_id, unlimited_playlist_name: "Trending", …}); POST
 *   /tiktok/v1/creator/music/unlimited/playlist/detail/?aid=1988 with
 *   {page_num, page_size, unlimited_playlist_id} → `data.playlist_music_list[]` (Trending: 100 tracks).
 * - Every track: id_str, title, author, is_original_sound, is_commerce_music, is_unlimited_music (only
 *   present on library tracks), has_commerce_right(_strict), is_commerce_music_strict, commercial_right_type.
 *   The picker's rows carry the same id as `data-item-id`.
 * VERIFY (not yet run as the extension itself): that the content script's fetch of these URLs and its
 * PerformanceObserver behave as they did from the page (the showcase reader does the same kind of
 * read). VERIFY: "Trending" as the top list (the account's picker has no commercial/top-50 tab).
 */

export const RECOMMEND_PATH = '/aweme/v1/music/recommend/by/video/';
export const LIBRARY_PLAYLISTS_URL = '/tiktok/v1/creator/music/unlimited/playlist/list/?aid=1988';
export const LIBRARY_PLAYLIST_URL = '/tiktok/v1/creator/music/unlimited/playlist/detail/?aid=1988';
/** The library playlist we take the top tracks from (TikTok shows its name untranslated). */
export const TOP_PLAYLIST_NAMES = ['trending'];
/** "Top 50": the first 50 tracks of that playlist. */
export const TOP_COUNT = 50;

export interface Track {
  id: string;
  title: string;
  author: string;
}

interface RawTrack {
  id_str?: unknown;
  title?: unknown;
  author?: unknown;
  is_original_sound?: unknown;
  is_commerce_music?: unknown;
  is_unlimited_music?: unknown;
}

/**
 * Free for commercial use = in TikTok's royalty-free library ("use these sounds without usage
 * restrictions"): `is_unlimited_music` AND `is_commerce_music`, and never a user's "original sound".
 * Deliberately strict: TikTok's other commerce flags (has_commerce_right_strict, …) are undocumented,
 * so a track that only carries those is NOT taken. Anything missing or not exactly `true` = no.
 */
export function isCommercialTrack(raw: unknown): boolean {
  const track = raw as RawTrack | null;
  if (!track || typeof track !== 'object') return false;
  return track.is_unlimited_music === true && track.is_commerce_music === true && track.is_original_sound !== true;
}

function trackOf(raw: RawTrack): Track | null {
  const id = typeof raw.id_str === 'string' && /^\d{5,25}$/.test(raw.id_str) ? raw.id_str : null;
  const title = typeof raw.title === 'string' ? raw.title.trim() : '';
  if (!id || !title) return null;
  return { id, title: title.slice(0, 120), author: typeof raw.author === 'string' ? raw.author.trim().slice(0, 120) : '' };
}

/** Only the commercially usable tracks of a list, in TikTok's order. */
function commercialTracks(list: unknown): Track[] {
  if (!Array.isArray(list)) return [];
  return list.flatMap((raw: unknown) => {
    if (!isCommercialTrack(raw)) return [];
    const track = trackOf(raw as RawTrack);
    return track ? [track] : [];
  });
}

export type TrackList = { ok: true; tracks: Track[] } | { ok: false; error: string };

/** The "For you" answer → the tracks we may use. */
export function parseRecommended(json: unknown): TrackList {
  const body = json as { status_code?: unknown; music_list?: unknown } | null;
  if (!body || typeof body !== 'object' || body.status_code !== 0) return { ok: false, error: 'TikTok didn’t return its recommended sounds' };
  return { ok: true, tracks: commercialTracks(body.music_list) };
}

/** The library's playlists → the id of the top (Trending) playlist; the first one when the name changed. */
export function parsePlaylists(json: unknown): string | null {
  const body = json as { status_code?: unknown; data?: { data?: unknown } } | null;
  if (!body || body.status_code !== 0 || !Array.isArray(body.data?.data)) return null;
  const lists = (body.data.data as { unlimited_playlist_id?: unknown; unlimited_playlist_name?: unknown }[]).filter(
    (l) => typeof l.unlimited_playlist_id === 'string' && /^\d+$/.test(l.unlimited_playlist_id),
  );
  const top = lists.find((l) => TOP_PLAYLIST_NAMES.includes(String(l.unlimited_playlist_name ?? '').trim().toLowerCase())) ?? lists[0];
  return (top?.unlimited_playlist_id as string | undefined) ?? null;
}

/** A library playlist's tracks (the top 50), only the commercially usable ones. */
export function parsePlaylist(json: unknown): TrackList {
  const body = json as { status_code?: unknown; data?: { playlist_music_list?: unknown } } | null;
  if (!body || body.status_code !== 0) return { ok: false, error: 'TikTok didn’t return its royalty-free top list' };
  const list = Array.isArray(body.data?.playlist_music_list) ? (body.data.playlist_music_list as unknown[]).slice(0, TOP_COUNT) : [];
  return { ok: true, tracks: commercialTracks(list) };
}

export function playlistRequest(playlistId: string): RequestInit {
  return {
    method: 'POST',
    credentials: 'include',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ page_num: 1, page_size: TOP_COUNT, unlimited_playlist_id: playlistId }),
  };
}

/** What we type into the picker's search box to find a library track. */
export function searchQuery(track: Track): string {
  return `${track.title} ${track.author}`.trim().slice(0, 80);
}

/** How a track is reported to Ellie and in the log. */
export function trackLabel(track: Track): string {
  return (track.author ? `${track.title} – ${track.author}` : track.title).slice(0, 200);
}

/** Fisher–Yates with an injectable random (tests). */
export function shuffled<T>(items: readonly T[], random: () => number = Math.random): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}
