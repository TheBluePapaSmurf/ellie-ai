import type { PostTaskDto } from '@ellie/mod-post-scheduler/contracts/extension';
import { ApiFailure, ellie } from './api';
import { MAX_SHOWCASE_BATCH, type ShopImportDto } from '@ellie/mod-products/contracts/extension';
import type { MusicResult, PopupMessage, PopupState, PostMode, ScheduleRequest, ShopState, ShowcaseReadRequest, StepResult, TaskImage, TokenMessage } from './messages';
import type { ShowcaseRead } from './showcase/reader';
import { addLog, appUrl, loadSettings, saveSettings } from './settings';

/**
 * Service worker. Once a day, first: check the showcase (new/changed products go to Ellie), then
 * start the day's Daily Drop. Then, every few minutes, ask Ellie for the next finished Daily Drop post, opens TikTok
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
    case 'plan-now':
      if (busy) return state();
      await saveSettings({ postMode: message.postMode, testMode: false });
      await addLog(message.postMode === 'draft' ? 'Saving the newest drop’s finished posts as drafts now…' : 'Scheduling the newest drop’s finished posts now…', 'info');
      void tick(true, true);
      return state();
    case 'set-post-mode':
      await saveSettings({ postMode: message.postMode });
      await addLog(POST_MODE_LOG[message.postMode], 'info');
      return state();
    case 'set-test-mode':
      await saveSettings({ testMode: message.testMode });
      return state();
    case 'set-music':
      await saveSettings({ music: message.music, musicSource: message.musicSource });
      await addLog(message.music ? `Posts get a royalty-free sound (${message.musicSource === 'library' ? 'top 50' : 'recommended, else top 50'}).` : 'Posts get no sound.', 'info');
      return state();
    case 'disconnect':
      await saveSettings({ token: null });
      await addLog('Disconnected');
      return state();
    case 'shop-state':
      return shopState();
    case 'shop-import':
      return startShopImport();
    case 'showcase-sync':
      void runExclusive(async () => {
        await syncShowcase();
      });
      return state();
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
  return { connected: Boolean(settings.token), appUrl: await appUrl(), postMode: settings.postMode, testMode: settings.testMode, music: settings.music, musicSource: settings.musicSource, busy, log: settings.log };
}

const POST_MODE_LOG: Record<PostMode, string> = {
  off: 'Posts are left alone (automatic scheduling off).',
  schedule: 'Finished posts are scheduled in TikTok Studio.',
  draft: 'Finished posts are saved as TikTok drafts to check first.',
};

/**
 * One round: the day's start (showcase check + drop, in every mode), then claim → schedule or
 * save as draft → report; continues with the next post after a pause. With posting off nothing
 * is claimed, also not by "Check now".
 * `now` ("Plan the drop now"): also the newest drop while it is still being made, with its
 * finished posts; the following ticks pick up the rest as they finish.
 */
async function tick(manual: boolean, now = false): Promise<void> {
  const settings = await loadSettings();
  if (busy || !settings.token) return;
  busy = true;
  try {
    await startDay(settings.dayStartedOn, manual);
    if (settings.postMode === 'off') {
      if (manual) await addLog('Automatic scheduling is off: choose “Schedule” or “Save as draft” to handle the drop’s posts.', 'info');
      return;
    }
    const claim = await ellie.claim(now);
    if (claim.state !== 'task') {
      if (manual) {
        await addLog(
          claim.state === 'done'
            ? 'Today’s drop is fully planned (for tomorrow)'
            : now
              ? 'No finished posts to plan right now (no drop yet, or none of its posts is ready). Try again in a few minutes.'
              : 'No finished drop to schedule yet. Use “Drop nu inplannen” to plan the posts that are ready.',
        );
      }
      return;
    }
    const started = Date.now();
    const result = await scheduleInStudio(claim.task, settings.testMode, settings.postMode === 'draft', settings.music ? settings.musicSource : 'off');
    await report(claim.task, result, Math.round((Date.now() - started) / 1000));
    if (result.outcome === 'tested') {
      // Test mode: one post, then stop (the claim is given back).
      await saveSettings({ postMode: 'off', testMode: false });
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

/**
 * Once per local day, with the first check of the day (just after midnight, or when Chrome opens),
 * in this order: showcase check, then the drop. Ellie only starts the drop when the extension
 * asks (after the check), so new and changed products are in it.
 * A manual check later that day asks for the drop again without re-reading the showcase (e.g.
 * after "Clear today's drop" in Ellie; "Showcase ophalen" reads the showcase on its own).
 */
async function startDay(startedOn: string | null, manual: boolean): Promise<void> {
  const today = localDate(new Date());
  if (startedOn === today && !manual) return;
  const status = await ellie.dailyStatus().catch((failure: unknown) => {
    // 403: this account has no Daily Drops; scheduling still works for drops started elsewhere.
    if (failure instanceof ApiFailure && failure.status === 403) return null;
    throw failure;
  });
  if (!status) {
    await saveSettings({ dayStartedOn: today });
    return;
  }
  let result = status;
  if (status.state === 'due') {
    // First the showcase, so new and changed products are in today's drop. A failed read never
    // blocks the drop: it is made with the products Ellie already has.
    if ((await loadSettings()).showcaseSyncedOn !== today) {
      await syncShowcase();
      await saveSettings({ showcaseSyncedOn: today });
    }
    result = await ellie.startDaily();
  }
  await saveSettings({ dayStartedOn: today });
  const messages: Record<Exclude<typeof result.state, 'due'>, [string, 'ok' | 'info' | 'bad']> = {
    started: ['Today’s Daily Drop is being made. Its posts are scheduled for tomorrow once it’s ready.', 'ok'],
    already: ['Today’s Daily Drop was already made.', 'info'],
    disabled: ['Daily Drops are switched off in Ellie.', 'info'],
    'not-set-up': ['Set up Daily Drops in Ellie first.', 'bad'],
  };
  if (result.state === 'due') return;
  const [text, tone] = messages[result.state];
  await addLog(text, tone);
}

/** Local calendar date (YYYY-MM-DD) of this computer. */
export function localDate(at: Date): string {
  return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`;
}

const SHOWCASE_IMPORT_WAIT_MS = 20 * 60_000;
const SHOWCASE_POLL_MS = 10_000;

/**
 * Reads the creator's showcase in a background TikTok Studio tab (the list Studio's product picker
 * uses), sends it to Ellie in batches and waits until Ellie imported it (worker), so the drop that
 * follows already has the products. Logs and returns on any problem.
 */
async function syncShowcase(): Promise<void> {
  const read = await readShowcaseInStudio();
  if (!read.ok) {
    await addLog(`Showcase not read: ${read.error}`, 'bad');
    return;
  }
  if (read.products.length === 0) {
    await addLog('Your showcase is empty (or TikTok showed no products).', 'info');
    return;
  }
  let started: ShopImportDto | null = null;
  try {
    const syncId = crypto.randomUUID();
    for (let i = 0; i < read.products.length || i === 0; i += MAX_SHOWCASE_BATCH) {
      const products = read.products.slice(i, i + MAX_SHOWCASE_BATCH);
      const final = i + MAX_SHOWCASE_BATCH >= read.products.length;
      const answer = await ellie.sendShowcase({ syncId, products, final });
      if (final) started = answer.import;
    }
  } catch (failure) {
    const busyImport = failure instanceof ApiFailure && failure.status === 409;
    await addLog(busyImport ? 'Showcase not imported: another product import is still running.' : `Showcase not sent to Ellie: ${messageOf(failure)}`, busyImport ? 'info' : 'bad');
    return;
  }
  await addLog(`Showcase read: ${read.products.length} products, Ellie is importing them…`, 'info');
  const done = started ? await waitForImport(started.id) : null;
  if (!done) {
    await addLog('The showcase import is taking long; the drop starts with the products Ellie has now.', 'info');
    return;
  }
  const conflicts = done.conflicts.length ? ` · ${done.conflicts.length} to check on the Products page` : '';
  await addLog(
    done.status === 'done'
      ? `Showcase imported: ${done.created} new, ${done.updated} updated, ${done.unchanged} unchanged${done.failed ? `, ${done.failed} failed` : ''}${conflicts}`
      : 'The showcase import failed in Ellie.',
    done.status === 'done' ? 'ok' : 'bad',
  );
}

async function readShowcaseInStudio(): Promise<ShowcaseRead> {
  const tab = await chrome.tabs.create({ url: STUDIO_URL, active: false });
  const tabId = tab.id!;
  try {
    await waitForTab(tabId);
    const request: ShowcaseReadRequest = { type: 'read-showcase' };
    return ((await withTimeout(sendToTab(tabId, request), TASK_TIMEOUT_MS)) as ShowcaseRead | null) ?? { ok: false, error: 'TikTok Studio didn’t answer in time' };
  } catch (error) {
    return { ok: false, error: messageOf(error) };
  } finally {
    await chrome.tabs.remove(tabId).catch(() => undefined);
  }
}

/** Polls Ellie until the import is finished; null when it takes too long. */
async function waitForImport(importId: string): Promise<ShopImportDto | null> {
  const until = Date.now() + SHOWCASE_IMPORT_WAIT_MS;
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, SHOWCASE_POLL_MS));
    // An extension API call keeps the service worker alive while it waits (Chrome ends idle ones).
    await chrome.runtime.getPlatformInfo();
    const latest = (await ellie.latestShopImport().catch(() => null))?.latest;
    if (latest?.id === importId && (latest.status === 'done' || latest.status === 'failed')) return latest;
  }
  return null;
}

/** Runs one job while nothing else runs (Studio and showcase never overlap). */
async function runExclusive(job: () => Promise<void>): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    await job();
  } catch (error) {
    await addLog(messageOf(error), 'bad');
  } finally {
    busy = false;
  }
}

async function report(task: PostTaskDto, result: StepResult, seconds: number): Promise<void> {
  const time = new Date(task.scheduledAt).toLocaleString('nl-NL', { weekday: 'short', hour: '2-digit', minute: '2-digit' });
  if (result.outcome === 'scheduled') {
    await ellie.report(task.id, { outcome: 'scheduled', productLinked: result.productLinked, linkProblem: result.linkProblem, savedAs: result.savedAs, music: result.music, musicProblem: result.musicProblem });
    if (result.savedAs === 'draft' && result.productLinked) {
      await addLog(`${task.productName}: saved as draft with product link (planned ${time}) · ${seconds} s. Check it in TikTok Studio → Drafts.`, 'ok');
    } else if (result.savedAs === 'draft') {
      await addLog(`${task.productName}: saved as draft (planned ${time}) · ${seconds} s. Add the product link in TikTok Studio and schedule it.`, 'info');
      await addLog(`${task.productName}: no product link – ${result.linkProblem ?? 'unknown reason'}`, 'bad');
    } else {
      await addLog(`${task.productName}: scheduled ${time} · ${seconds} s`, 'ok');
    }
    await logMusic(task, result);
  } else if (result.outcome === 'tested') {
    await ellie.report(task.id, { outcome: 'blocked', step: 'test-mode', error: 'Test run: stopped before scheduling' });
    const would = result.savedAs === 'draft' ? 'would be saved as draft' : 'would be scheduled';
    await logMusic(task, result);
    await addLog(`${task.productName}: test ${result.productLinked ? `with product link (${would})` : `without product link, would be saved as draft – ${result.linkProblem ?? 'unknown reason'}`}`, result.productLinked ? 'ok' : 'bad');
  } else {
    await ellie.report(task.id, { outcome: result.outcome, step: result.step, error: result.error });
    await addLog(`${task.productName}: ${result.step} – ${result.error}`, result.outcome === 'blocked' ? 'info' : 'bad');
  }
}

/** The post's sound, or why it has none (nothing when music is off). */
async function logMusic(task: PostTaskDto, result: MusicResult): Promise<void> {
  if (result.music) await addLog(`${task.productName}: sound “${result.music}”`, 'ok');
  else if (result.musicProblem) await addLog(`${task.productName}: no sound – ${result.musicProblem}`, 'bad');
}

/** Opens TikTok Studio in a background tab and lets the content script do the post. */
async function scheduleInStudio(task: PostTaskDto, testMode: boolean, asDraft: boolean, music: ScheduleRequest['music']): Promise<StepResult> {
  let images: TaskImage[];
  try {
    images = await Promise.all(task.images.map((image, i) => download(image.url, image.contentType, `ellie-${task.id.slice(-6)}-${i + 1}`)));
  } catch (error) {
    return { outcome: 'failed', step: 'download', error: String(error instanceof Error ? error.message : error) };
  }
  // When TikTok's page crashes ("Something went wrong") the post starts over once in a fresh tab.
  let result = await attemptInStudio(task, images, testMode, asDraft, music);
  if (result.outcome === 'failed' && result.step === 'studio-crashed') {
    await addLog(`${task.productName}: TikTok Studio crashed, trying again`, 'info');
    result = await attemptInStudio(task, images, testMode, asDraft, music);
  }
  return result;
}

async function attemptInStudio(task: PostTaskDto, images: TaskImage[], testMode: boolean, asDraft: boolean, music: ScheduleRequest['music']): Promise<StepResult> {
  const tab = await chrome.tabs.create({ url: STUDIO_URL, active: testMode });
  const tabId = tab.id!;
  let result: StepResult | undefined;
  try {
    await waitForTab(tabId);
    const request: ScheduleRequest = { type: 'schedule', task, images, testMode, asDraft, music };
    result = ((await withTimeout(sendToTab(tabId, request), TASK_TIMEOUT_MS)) as StepResult | null) ?? { outcome: 'failed', step: 'timeout', error: 'TikTok Studio didn’t finish in time' };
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
async function sendToTab(tabId: number, request: ScheduleRequest | ShowcaseReadRequest): Promise<StepResult | ShowcaseRead> {
  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      return (await chrome.tabs.sendMessage(tabId, request)) as StepResult | ShowcaseRead;
    } catch {
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  throw new Error('The Studio page didn’t answer (is the extension allowed on tiktok.com?)');
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([promise, new Promise<null>((resolve) => setTimeout(() => resolve(null), ms))]);
}
