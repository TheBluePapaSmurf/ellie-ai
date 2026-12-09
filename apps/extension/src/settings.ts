import type { SchedulerAccountDto } from '@ellie/mod-post-scheduler/contracts/extension';
import type { FinalClick, LogLine, ManualRound, MusicSource, PostMode, Progress, RoundSummary, SeenAccount, StepResult } from './messages';

/** What the extension remembers (chrome.storage.local). The access token never leaves this store and the API calls. */
export interface Settings {
  token: string | null;
  /**
   * When the extension works by itself: false (the default) = only when the user presses a button
   * ("Plan the drop now", "Start today's drop"); true = every few minutes it starts the day's drop
   * (showcase check first) and plans every finished post. User decision 2026-12-09: automatic
   * planning confused users who wanted to pause or switch TikTok accounts.
   */
  automatic: boolean;
  /** How posts are handled: scheduled in TikTok Studio, or filled in and saved as a draft to check first. */
  postMode: PostMode;
  /** The manual "Plan the drop now" round in progress, or null. */
  round: ManualRound | null;
  testMode: boolean;
  /**
   * Add a sound to every post the extension schedules or saves as a draft (also in test mode). Only
   * tracks TikTok marks as royalty-free for commercial use are ever taken; no usable track = the post
   * goes on without sound. On by default, from the recommended sounds (falling back to the top 50).
   */
  music: boolean;
  musicSource: MusicSource;
  /**
   * "Rustig uploaden (voor tragere computers)": photos go in one at a time, each stored before the
   * next, with longer pauses throughout. Per computer (chrome.storage.local), off by default; with
   * it off only a retry after a photo TikTok didn't store goes one at a time.
   */
  slowUpload: boolean;
  /** The Ellie account + linked TikTok account, as Ellie last answered (popup header). */
  account: SchedulerAccountDto | null;
  /** The TikTok account last seen in TikTok Studio on this computer. */
  tiktokSeen: SeenAccount | null;
  /** Set when a round stopped because Studio showed another (or no confirmed) TikTok account. */
  accountProblem: string | null;
  /** The post in progress, for the popup. */
  progress: Progress | null;
  /** What the last round did (until the next one starts). */
  summary: RoundSummary | null;
  /** The three-screen explanation was shown once. */
  onboarded: boolean;
  log: LogLine[];
  /** Local date (YYYY-MM-DD) on which the extension last started (or checked) the day's drop. */
  dayStartedOn: string | null;
  /** Local date on which the showcase was last read for a drop (a re-start that day skips it). */
  showcaseSyncedOn: string | null;
  /**
   * The post being handled right now, with its final-click announcement once the content script
   * sent it. Left behind when the service worker stopped mid-post: the next tick reports it
   * (unconfirmed after a final click, otherwise given back) instead of losing it.
   */
  inFlight: InFlight | null;
  /** A result Ellie hasn't received yet: sent before the next claim. */
  pendingReport: PendingReport | null;
}

export interface PostRef {
  id: string;
  productName: string;
  scheduledAt: string;
}

export interface InFlight {
  task: PostRef;
  startedAt: number;
  finalClick: FinalClick | null;
}

export interface PendingReport {
  task: PostRef;
  result: StepResult;
  seconds: number;
}

// Every install (and every update from ≤ 0.3, whose postMode mixed "when" and "how") starts with
// automatic planning off.
const DEFAULTS: Settings = { token: null, automatic: false, postMode: 'schedule', round: null, testMode: false, music: true, musicSource: 'recommended', slowUpload: false, account: null, tiktokSeen: null, accountProblem: null, progress: null, summary: null, onboarded: false, log: [], dayStartedOn: null, showcaseSyncedOn: null, inFlight: null, pendingReport: null };
const MAX_LOG = 30;

export async function loadSettings(): Promise<Settings> {
  const stored = (await chrome.storage.local.get(Object.keys(DEFAULTS) as (keyof Settings)[])) as Partial<Settings>;
  const settings = { ...DEFAULTS, ...stored };
  // Before 0.4 postMode also had 'off'.
  if ((settings.postMode as string) !== 'draft') settings.postMode = 'schedule';
  return settings;
}

export async function saveSettings(changes: Partial<Settings>): Promise<void> {
  await chrome.storage.local.set(changes);
}

export async function addLog(text: string, tone: LogLine['tone'] = 'info'): Promise<void> {
  const { log } = await loadSettings();
  await saveSettings({ log: [{ at: new Date().toISOString(), text, tone }, ...log].slice(0, MAX_LOG) });
}

/** The Ellie environment this build belongs to (filled in when the zip is made). */
export async function appUrl(): Promise<string> {
  const response = await fetch(chrome.runtime.getURL('config.json'));
  const config = (await response.json()) as { appUrl: string };
  return config.appUrl.replace(/\/$/, '');
}
