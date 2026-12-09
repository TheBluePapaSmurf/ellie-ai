/**
 * Keeps a TikTok Studio tab that the extension opened working while it isn't on screen.
 *
 * Chrome treats a background tab (or any tab of a minimised window, or all of them on a locked
 * screen) as hidden: no animation frames, no focus events, no `transitionend`, and every timer
 * waits at least a second. TikTok's form (Draft.js description, hashtag list, sound picker,
 * product dialog, date picker) stalls on that: only the photo upload got through.
 * Measured in Chromium 2026-12-09: a hidden tab with focus emulation reports visible, has focus,
 * runs animation frames, transitions and normal timers, also in a minimised window.
 *
 * Focus emulation is a DevTools command, so the extension attaches Chrome's debugger to its OWN
 * tab for the length of one post and detaches afterwards. Chrome shows a "started debugging this
 * browser" bar meanwhile. Best effort: when attaching isn't possible (DevTools open on the tab,
 * or the user cancelled the bar) the post still runs, as before.
 */

const PROTOCOL_VERSION = '1.3';

export interface AwakeTab {
  /** Null when the tab is kept awake; otherwise why not. */
  problem: string | null;
  release: () => Promise<void>;
}

export async function keepTabAwake(tabId: number): Promise<AwakeTab> {
  const target: chrome.debugger.Debuggee = { tabId };
  try {
    await chrome.debugger.attach(target, PROTOCOL_VERSION);
  } catch (error) {
    return { problem: messageOf(error), release: async () => undefined };
  }
  try {
    await chrome.debugger.sendCommand(target, 'Emulation.setFocusEmulationEnabled', { enabled: true });
  } catch (error) {
    await chrome.debugger.detach(target).catch(() => undefined);
    return { problem: messageOf(error), release: async () => undefined };
  }
  return { problem: null, release: () => chrome.debugger.detach(target).catch(() => undefined) };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
