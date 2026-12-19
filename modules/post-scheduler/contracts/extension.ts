/**
 * Zod-free part of the post-scheduler contract, so the Chrome extension's bundles stay small.
 * Public contract of the post-scheduler module: the Chrome extension claims finished Daily Drop
 * posts one at a time, schedules each in TikTok Studio and reports the outcome.
 */

export const POST_SCHEDULER_API = '/api/post-scheduler';

/**
 * Posts are scheduled between these local times, in minutes after midnight (end inclusive):
 * 05:00–23:55 (TikTok's time picker has 5-minute steps, so 23:55 is the last time of a day).
 */
export const SCHEDULE_WINDOW = { startMinute: 5 * 60, endMinute: 23 * 60 + 55 } as const;
/** Minimum time between two posts of a drop. */
export const MIN_GAP_MINUTES = 20;
/** TikTok Studio's time picker has 5-minute steps. */
export const SLOT_STEP_MINUTES = 5;
/** TikTok needs a post scheduled at least 15 minutes ahead; we keep some margin. */
export const MIN_LEAD_MINUTES = 20;
/** TikTok Studio schedules at most 10 days ahead. */
export const MAX_DAYS_AHEAD = 10;
/** A drop is planned on the NEXT local day (05:00–23:55), never on the day it was made. */
export const SCHEDULE_DAY_OFFSET = 1;
/**
 * A claimed task returns to the queue when the extension doesn't report back within this time.
 * Longer than the extension's own task timeout (25 min, incl. up to 3 upload attempts), so a slow
 * post is never handed out twice.
 */
export const LEASE_MINUTES = 40;
export const MAX_ATTEMPTS = 3;
/** TikTok Studio's description limit (caption + hashtags). */
export const MAX_DESCRIPTION = 4000;

/**
 * `draft`: filled in and saved as a TikTok draft (no product link found); the seller schedules it.
 * `unconfirmed`: the extension lost contact right after the final click; it may be in TikTok, so it
 * is never handed out again (the seller checks TikTok Studio).
 */
export type ScheduledPostStatus = 'waiting' | 'claimed' | 'scheduled' | 'draft' | 'unconfirmed' | 'failed' | 'skipped' | 'expired';

/** Hashtags per post in TikTok: Ellie writes 3, a template of the user's own may bring up to 5 (extension 0.6.2). */
export const MAX_POST_HASHTAGS = 5;

/** The post's hashtags as they go into TikTok: "#word", valid characters only, unique, at most MAX_POST_HASHTAGS. */
export function postHashtags(hashtags: readonly string[]): string[] {
  const tags = hashtags
    .map((tag) => tag.trim().replace(/^#*/, ''))
    .filter((tag) => /^[\p{L}\p{N}_]+$/u.test(tag))
    .map((tag) => `#${tag}`);
  return [...new Set(tags)].slice(0, MAX_POST_HASHTAGS);
}

/** The caption part of the description, leaving room for the hashtags within TikTok's limit. */
export function postCaption(caption: string): string {
  const room = MAX_DESCRIPTION - 2 - MAX_POST_HASHTAGS * 101;
  const text = caption.trim();
  return text.length > room ? text.slice(0, room) : text;
}

/** The post text for TikTok's description: the caption, a blank line, then the hashtags. */
export function postDescription(caption: string, hashtags: readonly string[]): string {
  const tags = postHashtags(hashtags);
  const text = tags.length > 0 ? `${caption.trim()}\n\n${tags.join(' ')}` : caption.trim();
  return text.length > MAX_DESCRIPTION ? text.slice(0, MAX_DESCRIPTION) : text;
}

export interface PostTaskImage {
  /** Short-lived signed URL: download right after claiming. */
  url: string;
  contentType: string;
  width: number;
  height: number;
}

/** A post for the extension to schedule in TikTok Studio. */
export interface PostTaskDto {
  id: string;
  productName: string;
  /** ISO time; the extension sets it in the browser's local time zone. */
  scheduledAt: string;
  /** Caption + hashtags. */
  caption: string;
  hashtags: string[];
  /** TikTok Shop product id for "Add link → Products", or null. */
  tiktokProductId: string | null;
  /** In post order (carousel slides first to last). */
  images: PostTaskImage[];
  attempt: number;
}

/**
 * idle: no drop today, or it is still being made; done: every post of the drop is handled;
 * task: here is the next post.
 */
/**
 * `idle`: nothing to do right now (no finished drop yet, or one of its posts is still being made).
 * `done`: every post of the drop has an outcome; `needsCheck` of them failed or are unconfirmed
 * (look in Ellie / TikTok Studio), so "fully planned" is only true when it is 0.
 */
export type ClaimResultDto =
  | { state: 'idle'; task: null }
  | { state: 'done'; task: null; needsCheck: number }
  | { state: 'task'; task: PostTaskDto };



export interface ScheduledPostDto {
  id: string;
  entryId: string;
  productName: string;
  status: ScheduledPostStatus;
  scheduledAt: string;
  productLinked: boolean | null;
  /** The sound added in TikTok Studio ("Title – Artist"), or null. */
  music: string | null;
  /** Why no sound was added (null = it has one, or music was off). */
  musicProblem: string | null;
  attempts: number;
  step: string | null;
  error: string | null;
}

/** The current drop's posts as the scheduler sees them (popup + Daily page). */
export interface SchedulerStatusDto {
  runId: string | null;
  posts: ScheduledPostDto[];
}

/**
 * The newest drop as the extension's confirmation screen shows it ("25 posts for Wed 10 Dec,
 * 05:10–23:40"). Times are the plan (or the tasks' times once they exist), in ISO.
 */
export interface DropOverviewDto {
  runId: string | null;
  /** Local date the drop was made, and the local date its posts are planned on (the next day). */
  runDate: string | null;
  planDate: string | null;
  timezone: string | null;
  /** Posts of the drop (finished + still being made; unusable ones not counted). */
  total: number;
  /** Finished and not yet handled: what "Inplannen" would do now. */
  toPlan: number;
  /** Still being made: planned as soon as they are ready. */
  inProgress: number;
  scheduled: number;
  drafts: number;
  /** Failed: "Mislukte opnieuw proberen" gives them a fresh round. */
  failed: number;
  /** May be in TikTok already: check TikTok Studio, never tried again. */
  unconfirmed: number;
  /** Posts that can't be posted (a missing image or caption). */
  unusable: number;
  firstAt: string | null;
  lastAt: string | null;
}

// ---- Connecting the extension (window messages on APP_URL/extension/connect) ----

/** The extension's content script announces itself on the connect page. */
export const EXTENSION_READY_MESSAGE = 'ellie-extension:ready';
/** The connect page hands the new access token to the extension. */
export const EXTENSION_TOKEN_MESSAGE = 'ellie-extension:token';
/** The extension confirms it stored the token. */
export const EXTENSION_CONNECTED_MESSAGE = 'ellie-extension:connected';
export const EXTENSION_CONNECT_PATH = '/extension/connect';
/** Where extensions built before 2026-12-08 open the connect page; the web app still serves it. */
export const LEGACY_EXTENSION_CONNECT_PATH = '/admin/extension/connect';
/** The extension's own page in the web app: download, install steps, connected browsers. */
export const EXTENSION_PAGE_PATH = '/extension';

// ---- Download the extension (admins and custom-plan customers) ----

export const EXTENSION_DOWNLOAD_API = '/api/extension/download';

/** The browsers the extension is built for (one code base, apps/extension build.mjs). */
export const EXTENSION_BROWSERS = ['chrome', 'firefox'] as const;
export type ExtensionBrowser = (typeof EXTENSION_BROWSERS)[number];

/**
 * available false = the extension isn't built on this server (run `pnpm extension:build`).
 * `signed`: Firefox only installs add-ons Mozilla signed; a Firefox download without a signed
 * .xpi for this environment is the plain zip (about:debugging, until Firefox restarts).
 * Chrome downloads are always the zip (Load unpacked), `signed` false.
 */
export type ExtensionDownloadDto =
  | { available: true; browser: ExtensionBrowser; version: string; url: string; fileName: string; signed: boolean }
  | { available: false; browser: ExtensionBrowser };

/** The browser a user agent belongs to, for the download page's default (Firefox, else Chrome). */
export function extensionBrowserFor(userAgent: string): ExtensionBrowser {
  return /\bFirefox\//.test(userAgent) && !/\bSeamonkey\//i.test(userAgent) ? 'firefox' : 'chrome';
}

/** What the extension reports for a claimed post (validated by TaskResultInput). */
export type TaskResult =
  | {
      outcome: 'scheduled';
      productLinked: boolean;
      /** Why no product link was added. */
      linkProblem?: string | null;
      /** Default scheduled. */
      savedAs?: 'scheduled' | 'draft';
      /** The royalty-free sound added ("Title – Artist"); null/absent = none. */
      music?: string | null;
      /** Why no sound was added (absent = music off). */
      musicProblem?: string | null;
      /** The text in TikTok’s description field right before the final click (diagnostics). */
      description?: string | null;
      extensionVersion?: string;
    }
  | { outcome: 'failed' | 'blocked'; step: string; error: string; extensionVersion?: string };

// ---- The TikTok account this Ellie account schedules for ----

/** GET: who is connected (Ellie + the linked TikTok account); PUT: link/replace; DELETE: unlink. */
export const SCHEDULER_ACCOUNT_API = `${POST_SCHEDULER_API}/account`;

export interface TikTokAccountDto {
  /** Without "@", lower case. */
  handle: string;
  displayName: string | null;
  confirmedAt: string;
}

export interface SchedulerAccountDto {
  ellie: { name: string; email: string };
  /** Null = not confirmed yet: the extension asks once before the first post. */
  tiktok: TikTokAccountDto | null;
}

/** A TikTok handle as stored and compared: no "@", no spaces, lower case (TikTok handles ignore case). */
export function normalizeHandle(handle: string): string {
  return handle.trim().replace(/^@+/, '').trim().toLowerCase();
}

export function sameTikTokAccount(a: string, b: string): boolean {
  return normalizeHandle(a) !== '' && normalizeHandle(a) === normalizeHandle(b);
}

/** What the extension says when Studio is logged in to another TikTok account than the linked one. */
export function accountMismatchText(loggedIn: string, linked: string): string {
  const seen = `@${normalizeHandle(loggedIn)}`;
  const own = `@${normalizeHandle(linked)}`;
  return `Je bent op TikTok ingelogd als ${seen}, maar dit Ellie-account plant in voor ${own}. Log in als ${own} of koppel een ander Ellie-account.`;
}
