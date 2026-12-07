import type { PostTaskDto } from '@ellie/mod-post-scheduler/contracts/extension';
import { ApiFailure, ellie } from './api';
import type { PopupMessage, PopupState, ScheduleRequest, ShopState, StepResult, TaskImage, TokenMessage } from './messages';
import { addLog, appUrl, loadSettings, saveSettings } from './settings';

/**
 * Service worker: every few minutes asks Ellie for the next finished Daily Drop post, opens TikTok
 * Studio in a background tab, lets the content script fill in and schedule the post, and reports
 * the outcome. One post at a time, at a human pace. Nothing is ever published right away.
 */

const TICK_MINUTES = 5;
const STUDIO_URL = 'https://www.tiktok.com/tiktokstudio/upload?tab=photo';
const TASK_TIMEOUT_MS = 6 * 60_000;
/** Pause between two posts of a drop (seconds). */
const PAUSE_BETWEEN_POSTS: [number, number] = [5, 15];

let busy = false;

chrome.runtime.onInstalled.addListener(() => void chrome.alarms.create('tick', { periodInMinutes: TICK_MINUTES, delayInMinutes: 1 }));
chrome.runtime.onStartup.addListener(() => void chrome.alarms.create('tick', { periodInMinutes: TICK_MINUTES, delayInMinutes: 1 }));
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'tick' || alarm.name === 'next') void tick(false);
});

chrome.runtime.onMessage.addListener((message: TokenMessage | PopupMessage, sender, sendResponse) => {
  void handle(message, sender).then(sendResponse, (error: unknown) => sendResponse({ error: String(error) }));
  return true;
});

async function handle(message: TokenMessage | PopupMessage, sender: chrome.runtime.MessageSender): Promise<unknown> {
  switch (message.type) {
    case 'token': {
      // Only the connect page of this build's own Ellie environment may hand over a token.
      const expected = await appUrl();
      const from = sender.url ? new URL(sender.url).origin : '';
      if (from !== new URL(expected).origin || new URL(message.appUrl).origin !== new URL(expected).origin) throw new Error('Wrong Ellie address');
      if (!message.token.startsWith('ellie_ext_')) throw new Error('Not an Ellie token');
      await saveSettings({ token: message.token });
      await addLog('Connected to Ellie', 'ok');
      void tick(false);
      return { ok: true };
    }
    case 'state':
      return state();
    case 'run-now':
      void tick(true);
      return state();
    case 'set-enabled':
      await saveSettings({ enabled: message.enabled });
      return state();
    case 'set-test-mode':
      await saveSettings({ testMode: message.testMode });
      return state();
    case 'disconnect':
      await saveSettings({ token: null });
      await addLog('Disconnected');
      return state();
    case 'shop-state':
      return shopState();
    case 'shop-import':
      return startShopImport();
  }
}

/** The seller's TikTok Shop connection and newest import, as the popup shows them. */
async function shopState(notice: string | null = null): Promise<ShopState> {
  try {
    const [connections, imports] = await Promise.all([ellie.shopConnections(), ellie.latestShopImport()]);
    const shop = connections.tiktokShop;
    return {
      available: shop.available,
      demo: shop.demo,
      shopName: shop.connection?.shopName ?? null,
      needsReconnect: shop.connection?.needsReconnect ?? false,
      latest: imports.latest,
      error: null,
      notice,
    };
  } catch (failure) {
    return { available: false, demo: false, shopName: null, needsReconnect: false, latest: null, error: messageOf(failure), notice: null };
  }
}

/** Queues the import on Ellie's server (the worker does the work; the popup may close). */
async function startShopImport(): Promise<ShopState> {
  try {
    await ellie.startShopImport();
    await addLog('TikTok Shop import started', 'info');
    return shopState();
  } catch (failure) {
    // 409 = one is already running: the state shows its progress.
    if (failure instanceof ApiFailure && failure.status === 409) return shopState();
    if (failure instanceof ApiFailure && failure.status === 429) return shopState('Je hebt het afgelopen uur al een paar keer geïmporteerd. Probeer het later nog eens.');
    return shopState(`De import kon niet starten: ${messageOf(failure)}`);
  }
}

function messageOf(failure: unknown): string {
  return failure instanceof Error ? failure.message : String(failure);
}

async function state(): Promise<PopupState> {
  const settings = await loadSettings();
  return { connected: Boolean(settings.token), appUrl: await appUrl(), enabled: settings.enabled, testMode: settings.testMode, busy, log: settings.log };
}

/** One round: claim → schedule → report; continues with the next post after a pause. */
async function tick(manual: boolean): Promise<void> {
  const settings = await loadSettings();
  if (busy || !settings.token || (!settings.enabled && !manual)) return;
  busy = true;
  try {
    const claim = await ellie.claim();
    if (claim.state !== 'task') {
      if (manual) await addLog(claim.state === 'done' ? 'Today’s drop is fully handled' : 'No finished drop to schedule yet');
      return;
    }
    const started = Date.now();
    const result = await scheduleInStudio(claim.task, settings.testMode);
    await report(claim.task, result, Math.round((Date.now() - started) / 1000));
    if (result.outcome === 'tested') {
      // Test mode: one post, then stop (the claim is given back).
      await saveSettings({ enabled: false, testMode: false });
      await addLog('Test finished: check the Studio tab. Automatic scheduling is paused.', 'info');
      return;
    }
    if (result.outcome === 'scheduled' || result.outcome === 'failed') {
      const [min, max] = PAUSE_BETWEEN_POSTS;
      await chrome.alarms.create('next', { when: Date.now() + (min + Math.random() * (max - min)) * 1000 });
    }
  } catch (error) {
    if (error instanceof ApiFailure && error.status === 401) {
      await saveSettings({ token: null });
      await addLog('The connection with Ellie was revoked. Connect again from the admin center.', 'bad');
    } else {
      await addLog(`Ellie unreachable: ${String(error instanceof Error ? error.message : error)}`, 'bad');
    }
  } finally {
    busy = false;
  }
}

async function report(task: PostTaskDto, result: StepResult, seconds: number): Promise<void> {
  const time = new Date(task.scheduledAt).toLocaleString('nl-NL', { weekday: 'short', hour: '2-digit', minute: '2-digit' });
  if (result.outcome === 'scheduled') {
    await ellie.report(task.id, { outcome: 'scheduled', productLinked: result.productLinked, linkProblem: result.linkProblem, savedAs: result.savedAs });
    if (result.savedAs === 'draft') {
      await addLog(`${task.productName}: saved as draft (planned ${time}) · ${seconds} s. Add the product link in TikTok Studio and schedule it.`, 'info');
      await addLog(`${task.productName}: no product link – ${result.linkProblem ?? 'unknown reason'}`, 'bad');
    } else {
      await addLog(`${task.productName}: scheduled ${time} · ${seconds} s`, 'ok');
    }
  } else if (result.outcome === 'tested') {
    await ellie.report(task.id, { outcome: 'blocked', step: 'test-mode', error: 'Test run: stopped before scheduling' });
    await addLog(`${task.productName}: test ${result.productLinked ? 'with product link (would be scheduled)' : `without product link, would be saved as draft – ${result.linkProblem ?? 'unknown reason'}`}`, result.productLinked ? 'ok' : 'bad');
  } else {
    await ellie.report(task.id, { outcome: result.outcome, step: result.step, error: result.error });
    await addLog(`${task.productName}: ${result.step} – ${result.error}`, result.outcome === 'blocked' ? 'info' : 'bad');
  }
}

/** Opens TikTok Studio in a background tab and lets the content script do the post. */
async function scheduleInStudio(task: PostTaskDto, testMode: boolean): Promise<StepResult> {
  let images: TaskImage[];
  try {
    images = await Promise.all(task.images.map((image, i) => download(image.url, image.contentType, `ellie-${task.id.slice(-6)}-${i + 1}`)));
  } catch (error) {
    return { outcome: 'failed', step: 'download', error: String(error instanceof Error ? error.message : error) };
  }
  // When TikTok's page crashes ("Something went wrong") the post starts over once in a fresh tab.
  let result = await attemptInStudio(task, images, testMode);
  if (result.outcome === 'failed' && result.step === 'studio-crashed') {
    await addLog(`${task.productName}: TikTok Studio crashed, trying again`, 'info');
    result = await attemptInStudio(task, images, testMode);
  }
  return result;
}

async function attemptInStudio(task: PostTaskDto, images: TaskImage[], testMode: boolean): Promise<StepResult> {
  const tab = await chrome.tabs.create({ url: STUDIO_URL, active: testMode });
  const tabId = tab.id!;
  let result: StepResult | undefined;
  try {
    await waitForTab(tabId);
    const request: ScheduleRequest = { type: 'schedule', task, images, testMode };
    result = (await withTimeout(sendToTab(tabId, request), TASK_TIMEOUT_MS)) ?? { outcome: 'failed', step: 'timeout', error: 'TikTok Studio didn’t finish in time' };
    return result;
  } catch (error) {
    result = { outcome: 'blocked', step: 'tab', error: String(error instanceof Error ? error.message : error) };
    return result;
  } finally {
    // Test mode leaves the tab open to check it; a crashed page is closed before the retry.
    const crashed = result?.outcome === 'failed' && result.step === 'studio-crashed';
    if (!testMode || crashed) await chrome.tabs.remove(tabId).catch(() => undefined);
  }
}

async function download(url: string, type: string, name: string): Promise<TaskImage> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Image download failed (${response.status})`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const ext = type === 'image/png' ? 'png' : type === 'image/webp' ? 'webp' : 'jpg';
  return { name: `${name}.${ext}`, type, base64: btoa(binary) };
}

function waitForTab(tabId: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      reject(new Error('TikTok Studio didn’t load'));
    }, 60_000);
    const listener = (id: number, info: { status?: string }) => {
      if (id === tabId && info.status === 'complete') {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    };
    chrome.tabs.onUpdated.addListener(listener);
  });
}

/** The content script may need a moment to load after the page completes. */
async function sendToTab(tabId: number, request: ScheduleRequest): Promise<StepResult> {
  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      return (await chrome.tabs.sendMessage(tabId, request)) as StepResult;
    } catch {
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  throw new Error('The Studio page didn’t answer (is the extension allowed on tiktok.com?)');
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([promise, new Promise<null>((resolve) => setTimeout(() => resolve(null), ms))]);
}
