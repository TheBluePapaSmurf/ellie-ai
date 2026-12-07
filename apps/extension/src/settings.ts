import type { LogLine, PostMode } from './messages';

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
  log: LogLine[];
  /** Local date (YYYY-MM-DD) on which the extension last started (or checked) the day's drop. */
  dayStartedOn: string | null;
  /** Local date on which the showcase was last read for a drop (a re-start that day skips it). */
  showcaseSyncedOn: string | null;
  /** Local date on which "waiting for the run hour" was last logged (once a day). */
  waitLoggedOn: string | null;
}

// postMode replaced `enabled` (on by default): every install starts with posting off.
const DEFAULTS: Settings = { token: null, postMode: 'off', testMode: false, log: [], dayStartedOn: null, showcaseSyncedOn: null, waitLoggedOn: null };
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
