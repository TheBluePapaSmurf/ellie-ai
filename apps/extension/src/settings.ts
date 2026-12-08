import type { FinalClick, LogLine, MusicSource, PostMode, StepResult } from './messages';

/** What the extension remembers (chrome.storage.local). The access token never leaves this store and the API calls. */
export interface Settings {
  token: string | null;
  /**
   * What happens with finished Daily Drop posts: nothing (off, the default), scheduled in TikTok
   * Studio, or filled in completely and saved as a TikTok draft to check first. The day's start
   * (showcase check + drop) runs in every mode.
   */
  postMode: PostMode;
  testMode: boolean;
  /**
   * Add a sound to every post the extension schedules or saves as a draft (also in test mode). Only
   * tracks TikTok marks as royalty-free for commercial use are ever taken; no usable track = the post
   * goes on without sound. On by default, from the recommended sounds (falling back to the top 50).
   */
  music: boolean;
  musicSource: MusicSource;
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

// postMode replaced `enabled` (on by default): every install starts with posting off.
const DEFAULTS: Settings = { token: null, postMode: 'off', testMode: false, music: true, musicSource: 'recommended', log: [], dayStartedOn: null, showcaseSyncedOn: null, inFlight: null, pendingReport: null };
const MAX_LOG = 30;

export async function loadSettings(): Promise<Settings> {
  const stored = (await chrome.storage.local.get(Object.keys(DEFAULTS) as (keyof Settings)[])) as Partial<Settings>;
  return { ...DEFAULTS, ...stored };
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
