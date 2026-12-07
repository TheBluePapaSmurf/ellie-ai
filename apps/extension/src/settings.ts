import type { LogLine } from './messages';

/** What the extension remembers (chrome.storage.local). The access token never leaves this store and the API calls. */
export interface Settings {
  token: string | null;
  enabled: boolean;
  testMode: boolean;
  log: LogLine[];
}

const DEFAULTS: Settings = { token: null, enabled: true, testMode: false, log: [] };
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
