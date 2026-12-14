import type { PostTaskDto } from '@ellie/mod-post-scheduler/contracts/extension';
import { ApiFailure, ellie } from './api';
import { keepTabAwake, type AwakeTab } from './awake';
import { MAX_SHOWCASE_BATCH, type ShopImportDto } from '@ellie/mod-products/contracts/extension';
import { LOST_CONTACT_WAIT_MS, leftForm, onUploadForm, outcomeAfterLostContact } from './delivery';
import { accountMismatchText, sameTikTokAccount, type SchedulerAccountDto } from '@ellie/mod-post-scheduler/contracts/extension';
import type { AccountCheck, AccountReadRequest, AccountSeenMessage, FinalClick, FinalClickMessage, MusicResult, PingAnswer, PingRequest, PopupMessage, PopupState, PostMode, ProgressMessage, ProgressPhase, RoundSummary, ScheduleRequest, ShopState, ShowcaseReadRequest, StepResult, StudioPage, TaskImage, TokenMessage } from './messages';
import { postNumber } from './popup-view';
import { plainReason } from './reasons';
import type { AccountRead } from './studio/account';
import type { ShowcaseRead } from './showcase/reader';
import { addLog, appUrl, loadSettings, saveSettings, type PendingReport, type PostRef } from './settings';

/**
 * Service worker. Asks Ellie for finished Daily Drop posts, opens TikTok Studio in its own
 * background tab (kept working off screen, awake.ts), lets the content script fill in and schedule
 * the post (or save it as a draft) and reports the outcome. One post at a time, at a human pace.
 * Nothing is ever published right away. By default it does nothing by itself: the user presses
 * "Plan the drop now" (one drop, then it stops) or chooses automatic planning (tick).
 */

const TICK_MINUTES = 5;
const STUDIO_URL = 'https://www.tiktok.com/tiktokstudio/upload?tab=photo';
/**
 * One post may take this long in Studio: up to 3 upload attempts (the first waits 30 s per photo plus
 * up to 60 s, the retries go one photo at a time; see steps.ts), then the form. Ellie's lease
 * (LEASE_MINUTES) is longer, so a slow post is never handed out twice.
 */
const TASK_TIMEOUT_MS = 25 * 60_000;
/** Chrome stops an idle service worker after ~30 s: an extension API call every 20 s keeps it up during a post. */
const KEEP_ALIVE_MS = 20_000;
/** The content script may need a moment after the page completes: pings until it answers. */
const PING_ATTEMPTS = 20;
const PING_INTERVAL_MS = 1500;
/** Pause between two posts of a drop (seconds). */
const PAUSE_BETWEEN_POSTS: [number, number] = [5, 15];

let busy = false;

chrome.runtime.onInstalled.addListener(() => void chrome.alarms.create('tick', { periodInMinutes: TICK_MINUTES, delayInMinutes: 1 }));
chrome.runtime.onStartup.addListener(() => void chrome.alarms.create('tick', { periodInMinutes: TICK_MINUTES, delayInMinutes: 1 }));
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'tick' || alarm.name === 'next') void tick('alarm');
});

/** Final-click announcements of the post in progress, by task id. */
const finalClicks = new Map<string, FinalClick>();

chrome.runtime.onMessage.addListener((message: TokenMessage | PopupMessage | FinalClickMessage | AccountSeenMessage | ProgressMessage, sender, sendResponse) => {
  void handle(message, sender).then(sendResponse, (error: unknown) => sendResponse({ error: String(error) }));
  return true;
});

async function handle(message: TokenMessage | PopupMessage | FinalClickMessage | AccountSeenMessage | ProgressMessage, sender: chrome.runtime.MessageSender): Promise<unknown> {
  switch (message.type) {
    case 'progress': {
      if (!sender.tab || !onUploadForm(sender.tab.url ?? sender.url)) throw new Error('Not a TikTok Studio tab');
      const { progress } = await loadSettings();
      if (progress?.taskId === message.taskId) await setPhase(message.phase, message.uploadAttempt ?? progress.uploadAttempt);
      return { ok: true };
    }
    case 'overview':
      return ellie.overview();
    case 'onboarded':
      await saveSettings({ onboarded: true });
      return state();
    case 'account-seen': {
      if (!sender.tab || !(sender.tab.url ?? sender.url ?? '').startsWith('https://www.tiktok.com/tiktokstudio')) throw new Error('Not a TikTok Studio tab');
      await saveSettings({ tiktokSeen: { ...message.account, at: new Date().toISOString() } });
      return { ok: true };
    }
    case 'check-account':
      return checkAccountNow();
    case 'link-account': {
      const account = await ellie.linkAccount(message.handle, message.displayName);
      await saveSettings({ account, accountProblem: null });
      await addLog(`TikTok-account @${account.tiktok?.handle ?? message.handle} hoort nu bij dit Ellie-account.`, 'ok');
      return state();
    }
    case 'unlink-account': {
      const account = await ellie.unlinkAccount();
      await saveSettings({ account });
      await addLog('Het TikTok-account is losgekoppeld. Bij de volgende keer inplannen bevestig je opnieuw welk account erbij hoort.', 'info');
      return state();
    }
    case 'final-click': {
      // Only a TikTok Studio tab speaks for a post; the announcement is kept before the click happens.
      if (!sender.tab || !onUploadForm(sender.tab.url ?? sender.url)) throw new Error('Not a TikTok Studio tab');
      const { type: _type, taskId, ...click } = message;
      finalClicks.set(taskId, click);
      const { inFlight } = await loadSettings();
      if (inFlight?.task.id === taskId) await saveSettings({ inFlight: { ...inFlight, finalClick: click } });
      return { ok: true };
    }
    case 'token': {
      // Only the connect page of this build's own Ellie environment may hand over a token.
      const expected = await appUrl();
      const from = sender.url ? new URL(sender.url).origin : '';
      if (from !== new URL(expected).origin || new URL(message.appUrl).origin !== new URL(expected).origin) throw new Error('Wrong Ellie address');
      if (!message.token.startsWith('ellie_ext_')) throw new Error('Not an Ellie token');
      await saveSettings({ token: message.token });
      await addLog('Gekoppeld aan Ellie.', 'ok');
      void tick('alarm');
      return { ok: true };
    }
    case 'state':
      return state();
    case 'run-now':
      void tick('start-day');
      return state();
    case 'plan-now': {
      const at = Date.now();
      // The number the confirmation screen showed, for "Post 3 van 25" (best effort).
      const overview = await ellie.overview().catch(() => null);
      const planned = overview ? overview.toPlan + overview.inProgress : undefined;
      await saveSettings({ round: { mode: message.postMode, startedAt: at, lastActiveAt: at, retry: true, planned, handled: 0 }, testMode: false, summary: null, accountProblem: null });
      await addLog(message.postMode === 'draft' ? 'Gestart: de posts van de nieuwste drop worden als concept opgeslagen.' : 'Gestart: de posts van de nieuwste drop worden ingepland.', 'info');
      // While a post is running the round continues right after it (the next-post alarm).
      if (!busy) void tick('press');
      return state();
    }
    case 'stop': {
      const { round, automatic } = await loadSettings();
      // Pressed again while the running post is being finished: already stopping, nothing new to say.
      if (!round && !automatic) return state();
      await saveSettings({ automatic: false, round: null });
      await addLog(busy ? 'Gestopt. De post die nu bezig is wordt nog afgemaakt, daarna niets meer.' : 'Gestopt. Er wordt niets ingepland tot je weer op start klikt.', 'info');
      if (round) await finishRound(round.mode, 'Je hebt het inplannen gestopt.');
      return state();
    }
    case 'set-automatic':
      await saveSettings({ automatic: message.automatic });
      await addLog(message.automatic ? 'Automatisch: de extensie start elke dag de drop en plant de posts zelf in.' : 'Alleen op jouw klik: de extensie doet niets uit zichzelf.', 'info');
      if (message.automatic && !busy) void tick('alarm');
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
      await addLog(message.music ? `Posts krijgen een royaltyvrij nummer (${message.musicSource === 'library' ? 'top 50' : 'aanbevolen, anders top 50'}).` : 'Posts krijgen geen muziek.', 'info');
      return state();
    case 'disconnect':
      await saveSettings({ token: null, account: null });
      await addLog('Losgekoppeld van Ellie.');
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
    await addLog('TikTok Shop-import gestart.', 'info');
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
  if (Date.now() - accountFetchedAt > ACCOUNT_REFRESH_MS) await refreshAccount();
  const settings = await loadSettings();
  return {
    connected: Boolean(settings.token),
    appUrl: await appUrl(),
    automatic: settings.automatic,
    postMode: settings.postMode,
    round: settings.round,
    testMode: settings.testMode,
    music: settings.music,
    musicSource: settings.musicSource,
    account: settings.token ? settings.account : null,
    tiktokSeen: settings.tiktokSeen,
    accountProblem: settings.accountProblem,
    progress: busy ? settings.progress : null,
    summary: settings.summary,
    onboarded: settings.onboarded,
    busy,
    log: settings.log,
  };
}

/** The popup header asks Ellie who is connected at most this often (the popup refreshes every 3 s). */
const ACCOUNT_REFRESH_MS = 60_000;
let accountFetchedAt = 0;

async function refreshAccount(): Promise<SchedulerAccountDto | null> {
  const { token } = await loadSettings();
  if (!token) return null;
  accountFetchedAt = Date.now();
  try {
    const account = await ellie.account();
    await saveSettings({ account });
    return account;
  } catch {
    return (await loadSettings()).account;
  }
}

/**
 * Whether this Studio tab may post for this Ellie account: the logged-in TikTok account must be the
 * one the user confirmed. Null = fine; otherwise why not (in plain Dutch, for the popup).
 */
async function accountProblemIn(tabId: number): Promise<string | null> {
  const read = await readAccountIn(tabId);
  if (read.ok) await saveSettings({ tiktokSeen: { ...read.account, at: new Date().toISOString() } });
  const account = await ellie.account();
  accountFetchedAt = Date.now();
  await saveSettings({ account });
  if (!read.ok) return 'Ellie kan niet zien op welk TikTok-account je bent ingelogd. Open TikTok Studio, controleer dat je bent ingelogd en probeer het opnieuw.';
  if (!account.tiktok) return `Bevestig eerst dat @${read.account.handle} bij dit Ellie-account hoort: klik op “Inplannen naar TikTok”.`;
  if (!sameTikTokAccount(read.account.handle, account.tiktok.handle)) return accountMismatchText(read.account.handle, account.tiktok.handle);
  return null;
}

async function readAccountIn(tabId: number): Promise<AccountRead> {
  const request: AccountReadRequest = { type: 'read-account' };
  try {
    return ((await withTimeout(chrome.tabs.sendMessage(tabId, request) as Promise<AccountRead>, 25_000)) as AccountRead | null) ?? { ok: false, error: 'TikTok Studio didn’t answer' };
  } catch (error) {
    return { ok: false, error: messageOf(error) };
  }
}

/** For the confirmation screen: reads the logged-in account in a background Studio tab (≈ 5–15 s). */
async function checkAccountNow(): Promise<AccountCheck> {
  const account = await refreshAccount().catch(() => null);
  const base = { ellie: account?.ellie ?? null, linked: account?.tiktok ?? null };
  if (busy) {
    // A post is running in its own tab: the account was checked there just now.
    const { tiktokSeen } = await loadSettings();
    return { ...base, seen: tiktokSeen, error: tiktokSeen ? null : 'Even geduld: er wordt al een post ingepland.' };
  }
  const tab = await chrome.tabs.create({ url: STUDIO_URL, active: false });
  const tabId = tab.id!;
  try {
    await waitForTab(tabId);
    await pingTab(tabId);
    const read = await readAccountIn(tabId);
    if (!read.ok) return { ...base, seen: null, error: 'TikTok Studio laat niet zien welk account is ingelogd. Ben je in deze Chrome ingelogd op TikTok?' };
    await saveSettings({ tiktokSeen: { ...read.account, at: new Date().toISOString() } });
    return { ...base, seen: read.account, error: null };
  } catch (error) {
    return { ...base, seen: null, error: `TikTok Studio ging niet open (${messageOf(error)}). Ben je in deze Chrome ingelogd op TikTok?` };
  } finally {
    await chrome.tabs.remove(tabId).catch(() => undefined);
  }
}

const POST_MODE_LOG: Record<PostMode, string> = {
  schedule: 'Posts worden ingepland in TikTok.',
  draft: 'Posts worden als concept opgeslagen, zodat je ze eerst zelf controleert.',
};

/** What started a round: an alarm (every few minutes, or the next post), "Start today's drop", or "Plan the drop now". */
type Trigger = 'alarm' | 'start-day' | 'press';

/** A manual round with nothing to do for this long stops by itself (a drop is made within 1–2 hours). */
const ROUND_IDLE_MS = 3 * 60 * 60_000;

/**
 * One round: claim → schedule or save as draft → report; continues with the next post after a
 * pause. What runs depends on the user's choice (Settings.automatic):
 * - automatic: the day's start (showcase check + drop) and every finished post, by itself;
 * - not automatic (default): nothing by itself. "Start today's drop" only starts the day; "Plan
 *   the drop now" starts a manual round that plans the newest drop (its finished posts now, the
 *   rest as they finish) and ends once that drop is handled, after ROUND_IDLE_MS without work, or
 *   on Stop. Switching TikTok accounts or pausing therefore never surprises the user.
 */
async function tick(trigger: Trigger): Promise<void> {
  const settings = await loadSettings();
  if (busy || !settings.token) return;
  busy = true;
  try {
    // A post the previous run couldn't finish or report goes to Ellie first, so it is never made twice.
    await settleInFlight();
    await sendPendingReport();
    let round = settings.round;
    if (round && Date.now() - round.lastActiveAt > ROUND_IDLE_MS) {
      const mode = round.mode;
      round = null;
      await saveSettings({ round: null });
      await addLog('Gestopt met inplannen: al 3 uur niets nieuws om in te plannen.', 'info');
      await finishRound(mode, 'Al 3 uur waren er geen nieuwe posts om in te plannen.');
    }
    if (settings.automatic || trigger === 'start-day') await startDay(settings.dayStartedOn, trigger === 'start-day');
    // Not automatic: only a manual round plans posts.
    if (!settings.automatic && !round) return;
    const mode = round?.mode ?? settings.postMode;
    const claim = await ellie.claim({ now: round !== null, retry: round?.retry === true });
    if (round?.retry) {
      round = { ...round, retry: false };
      await saveSettings({ round });
    }
    if (claim.state !== 'task') {
      const doneText =
        claim.state === 'done'
          ? claim.needsCheck > 0
            ? `Klaar, maar ${claim.needsCheck} ${claim.needsCheck === 1 ? 'post is' : 'posts zijn'} mislukt of misschien niet opgeslagen. Kijk hieronder waarom.`
            : 'Klaar: de hele drop is ingepland (voor morgen).'
          : null;
      if (round && doneText) {
        await saveSettings({ round: null });
        await addLog(doneText, claim.state === 'done' && claim.needsCheck > 0 ? 'bad' : 'ok');
        await finishRound(round.mode, null);
      } else if (trigger === 'press') {
        await addLog('Er zijn nog geen posts klaar om in te plannen. Ze worden ingepland zodra ze klaar zijn (de extensie blijft kijken; Stoppen beëindigt het).', 'info');
      } else if (trigger === 'start-day' && doneText) {
        await addLog(doneText, 'info');
      }
      return;
    }
    if (round) {
      round = { ...round, lastActiveAt: Date.now() };
      await saveSettings({ round });
    }
    const started = Date.now();
    const ref: PostRef = { id: claim.task.id, productName: claim.task.productName, scheduledAt: claim.task.scheduledAt };
    await saveSettings({
      inFlight: { task: ref, startedAt: started, finalClick: null },
      progress: { taskId: ref.id, productName: ref.productName, ...postNumber(round, ref.id), phase: 'opening', uploadAttempt: 0 },
    });
    const result = await keepingAwake(() =>
      scheduleInStudio(claim.task, { testMode: settings.testMode, asDraft: mode === 'draft', music: settings.music ? settings.musicSource : 'off' }),
    );
    // Stored first: when Ellie can't be reached now, the result goes before the next claim.
    await saveSettings({ pendingReport: { task: ref, result, seconds: Math.round((Date.now() - started) / 1000) }, inFlight: null, progress: null });
    // A round counts the posts it handled (the one given back for the account check doesn't count).
    const current = (await loadSettings()).round;
    if (current && !(result.outcome === 'blocked') && !(current.handledIds ?? []).includes(ref.id)) {
      const handledIds = [...(current.handledIds ?? []), ref.id];
      await saveSettings({ round: { ...current, handled: handledIds.length, handledIds } });
    }
    finalClicks.delete(claim.task.id);
    await sendPendingReport();
    if (result.outcome === 'blocked' && result.step === 'tiktok-account') {
      // Stops before the first post of this account: nothing more until the user solves it.
      await saveSettings({ automatic: false, round: null, accountProblem: result.error });
      await finishRound(mode, result.error);
      return;
    }
    if (result.outcome === 'scheduled' || result.outcome === 'tested') await saveSettings({ accountProblem: null });
    if (result.outcome === 'tested') {
      // Test mode: one post, then stop (the claim is given back).
      await saveSettings({ automatic: false, round: null, testMode: false });
      await addLog('Test klaar: kijk in het TikTok-tabblad hoe de post is ingevuld. Het inplannen is gestopt.', 'info');
      return;
    }
    if (result.outcome === 'scheduled' || result.outcome === 'failed') {
      const [min, max] = PAUSE_BETWEEN_POSTS;
      await chrome.alarms.create('next', { when: Date.now() + (min + Math.random() * (max - min)) * 1000 });
    }
  } catch (error) {
    if (error instanceof ApiFailure && error.status === 401) {
      await saveSettings({ token: null });
      await addLog('De koppeling met Ellie is ingetrokken. Koppel de extensie opnieuw via de extensiepagina in Ellie.', 'bad');
    } else {
      await addLog(`Ellie was niet bereikbaar. Controleer je internet; de extensie probeert het later opnieuw. (${String(error instanceof Error ? error.message : error)})`, 'bad');
    }
  } finally {
    busy = false;
    await saveSettings({ progress: null });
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
    started: ['Ellie maakt nu de drop van vandaag. Zodra hij klaar is, kun je hem inplannen voor morgen.', 'ok'],
    already: ['De drop van vandaag is al gemaakt.', 'info'],
    disabled: ['Daily Drops staan uit in Ellie.', 'info'],
    'not-set-up': ['Stel eerst Daily Drops in, in Ellie.', 'bad'],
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
    await addLog('Je showcase kon niet worden gelezen in TikTok Studio. De drop gebruikt de producten die Ellie al heeft.', 'bad');
    return;
  }
  if (read.products.length === 0) {
    await addLog('Je showcase is leeg (of TikTok liet geen producten zien).', 'info');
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
    await addLog(busyImport ? 'Showcase niet geïmporteerd: er loopt al een productimport.' : 'Je showcase kon niet naar Ellie worden gestuurd. Probeer het later nog eens.', busyImport ? 'info' : 'bad');
    return;
  }
  await addLog(`Showcase gelezen: ${read.products.length} producten, Ellie zet ze nu klaar…`, 'info');
  const done = started ? await waitForImport(started.id) : null;
  if (!done) {
    await addLog('Het klaarzetten van je showcase duurt lang; de drop start met de producten die Ellie nu heeft.', 'info');
    return;
  }
  const conflicts = done.conflicts.length ? ` · ${done.conflicts.length} om na te kijken op de pagina Producten` : '';
  await addLog(
    done.status === 'done'
      ? `Showcase klaar: ${done.created} nieuw, ${done.updated} bijgewerkt, ${done.unchanged} ongewijzigd${done.failed ? `, ${done.failed} overgeslagen` : ''}${conflicts}`
      : 'Het klaarzetten van je showcase is mislukt in Ellie.',
    done.status === 'done' ? 'ok' : 'bad',
  );
}

async function readShowcaseInStudio(): Promise<ShowcaseRead> {
  const tab = await chrome.tabs.create({ url: STUDIO_URL, active: false });
  const tabId = tab.id!;
  const awake = await awakeTab(tabId);
  try {
    await waitForTab(tabId);
    await pingTab(tabId);
    const request: ShowcaseReadRequest = { type: 'read-showcase' };
    return ((await withTimeout(chrome.tabs.sendMessage(tabId, request) as Promise<ShowcaseRead>, TASK_TIMEOUT_MS)) as ShowcaseRead | null) ?? { ok: false, error: 'TikTok Studio didn’t answer in time' };
  } catch (error) {
    return { ok: false, error: messageOf(error) };
  } finally {
    await awake.release();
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
    await addLog(`Er ging iets mis: ${messageOf(error)}`, 'bad');
  } finally {
    busy = false;
  }
}

/** Runs a long job while keeping the service worker alive (Chrome ends idle ones after ~30 s). */
async function keepingAwake<T>(job: () => Promise<T>): Promise<T> {
  const timer = setInterval(() => void chrome.runtime.getPlatformInfo(), KEEP_ALIVE_MS);
  try {
    return await job();
  } finally {
    clearInterval(timer);
  }
}

/**
 * The service worker stopped in the middle of a post (Chrome, a crash): that post is reported as
 * unconfirmed when its final click was announced (it may be in TikTok), otherwise given back.
 */
async function settleInFlight(): Promise<void> {
  const { inFlight, pendingReport } = await loadSettings();
  if (!inFlight || pendingReport) return;
  const result = outcomeAfterLostContact(inFlight.finalClick, false, 'The extension stopped while this post was being filled in');
  await saveSettings({ pendingReport: { task: inFlight.task, result, seconds: Math.round((Date.now() - inFlight.startedAt) / 1000) }, inFlight: null });
}

/**
 * Sends the stored result. Ellie not reachable = kept for the next tick (the error stops this tick,
 * so nothing new is claimed); 404/409 = Ellie no longer handles this post: dropped.
 */
async function sendPendingReport(): Promise<void> {
  const { pendingReport } = await loadSettings();
  if (!pendingReport) return;
  try {
    await report(pendingReport);
  } catch (failure) {
    if (failure instanceof ApiFailure && (failure.status === 404 || failure.status === 409)) {
      await saveSettings({ pendingReport: null });
      await addLog(`${pendingReport.task.productName}: Ellie had deze post al afgesloten.`, 'info');
      return;
    }
    throw failure;
  }
  await saveSettings({ pendingReport: null });
}

/** The wait summary in Dutch step names ("foto's 4,2 s · beschrijving 1,1 s"). */
function waitsText(waits: string): string {
  return waits.replace(/([a-z-]+) (\d+)\.(\d) s/g, (_all, name: string, whole: string, tenth: string) => `${WAIT_NAMES[name] ?? name} ${whole},${tenth} s`);
}

const WAIT_NAMES: Record<string, string> = {
  upload: 'foto’s',
  'remove-photo': 'foto’s verwijderen',
  description: 'beschrijving',
  hashtag: 'hashtags',
  'ai-label': 'AI-label',
  music: 'muziek',
  'product-link': 'product',
  'product-name': 'productnaam',
  'product-search': 'product zoeken',
  'close-dialog': 'venster sluiten',
  schedule: 'inplannen',
  'schedule-date': 'datum',
  'schedule-time': 'tijd',
  draft: 'concept opslaan',
  confirm: 'inplanknop',
  photos: 'foto’s controleren',
  login: 'TikTok openen',
};

async function report({ task, result, seconds }: PendingReport): Promise<void> {
  // More than one upload attempt: TikTok didn't store every photo the first time.
  if ((result.uploadAttempts ?? 0) > 1) await addLog(`${task.productName}: TikTok sloeg niet meteen alle foto’s op; ${result.uploadAttempts} keer geüpload.`, 'info');
  // Per step how long the post waited for TikTok (in seconds; for spotting a slow or stuck step).
  if (result.waits) await addLog(`${task.productName}: wachttijd per stap (${seconds} s in totaal): ${waitsText(result.waits)}.`, 'info');
  const time = new Date(task.scheduledAt).toLocaleString('nl-NL', { weekday: 'short', hour: '2-digit', minute: '2-digit' });
  if (result.outcome === 'scheduled') {
    await ellie.report(task.id, { outcome: 'scheduled', productLinked: result.productLinked, linkProblem: result.linkProblem, savedAs: result.savedAs, music: result.music, musicProblem: result.musicProblem, description: result.description ?? null });
    if (result.savedAs === 'draft' && result.productLinked) {
      await addLog(`${task.productName}: als concept opgeslagen, met product (gepland ${time}). Kijk in TikTok Studio bij Concepten.`, 'ok');
    } else if (result.savedAs === 'draft') {
      await addLog(`${task.productName}: als concept opgeslagen zonder product (gepland ${time}). Koppel het product in TikTok Studio en plan de post daar in.`, 'bad');
    } else {
      await addLog(`${task.productName}: ingepland op ${time} (${Math.max(1, Math.round(seconds / 60))} min)`, 'ok');
    }
    await logMusic(task, result);
  } else if (result.outcome === 'tested') {
    await ellie.report(task.id, { outcome: 'blocked', step: 'test-mode', error: 'Test run: stopped before scheduling' });
    const would = result.savedAs === 'draft' ? 'zou als concept worden opgeslagen' : 'zou worden ingepland';
    await logMusic(task, result);
    await addLog(`${task.productName}: test ${result.productLinked ? `met product (${would})` : 'zonder product (zou als concept worden opgeslagen)'}`, result.productLinked ? 'ok' : 'bad');
  } else {
    await ellie.report(task.id, { outcome: result.outcome, step: result.step, error: result.error.slice(0, 500) });
    const again = result.outcome === 'blocked' ? ' De post komt later opnieuw aan de beurt.' : '';
    await addLog(`${task.productName}: niet ingepland. ${plainReason(result.step, result.error)}${again}`, result.outcome === 'blocked' ? 'info' : 'bad');
  }
}

/** The post's sound, or why it has none (nothing when music is off). */
async function logMusic(task: { productName: string }, result: MusicResult): Promise<void> {
  if (result.music) await addLog(`${task.productName}: muziek “${result.music}”`, 'ok');
  else if (result.musicProblem) await addLog(`${task.productName}: geen muziek toegevoegd (geen geschikt royaltyvrij nummer gevonden)`, 'info');
}

/** Opens TikTok Studio in a background tab and lets the content script do the post. */
/** How the post is filled in (everything of the schedule request but the post itself). */
type PostRun = Omit<ScheduleRequest, 'type' | 'task' | 'images'>;

async function scheduleInStudio(task: PostTaskDto, run: PostRun): Promise<StepResult> {
  let images: TaskImage[];
  try {
    images = await Promise.all(task.images.map((image, i) => download(image.url, image.contentType, `ellie-${task.id.slice(-6)}-${i + 1}`)));
  } catch (error) {
    return { outcome: 'failed', step: 'download', error: String(error instanceof Error ? error.message : error) };
  }
  // When TikTok's page crashes ("Something went wrong") the post starts over once in a fresh tab.
  let result = await attemptInStudio(task, images, run);
  if (result.outcome === 'failed' && result.step === 'studio-crashed') {
    await addLog(`${task.productName}: TikTok Studio liep vast, de extensie probeert het opnieuw.`, 'info');
    result = await attemptInStudio(task, images, run);
  }
  return result;
}

async function attemptInStudio(task: PostTaskDto, images: TaskImage[], run: PostRun): Promise<StepResult> {
  const { testMode } = run;
  const tab = await chrome.tabs.create({ url: STUDIO_URL, active: testMode });
  const tabId = tab.id!;
  const awake = await awakeTab(tabId);
  let result: StepResult | undefined;
  try {
    try {
      await waitForTab(tabId);
      await pingTab(tabId);
      await setPhase('account');
    } catch (error) {
      // Nothing was sent yet: safe to try again later.
      result = { outcome: 'blocked', step: 'tab', error: messageOf(error) };
      return result;
    }
    // Never post for someone else: the logged-in TikTok account must be the confirmed one.
    const wrongAccount = await accountProblemIn(tabId);
    if (wrongAccount) {
      result = { outcome: 'blocked', step: 'tiktok-account', error: wrongAccount };
      return result;
    }
    result = await sendScheduleOnce(tabId, { type: 'schedule', task, images, ...run });
    return result;
  } finally {
    // Test mode leaves the tab open to check it; a crashed page is closed before the retry.
    const crashed = result?.outcome === 'failed' && result.step === 'studio-crashed';
    await awake.release();
    if (!testMode || crashed) await chrome.tabs.remove(tabId).catch(() => undefined);
  }
}

/** Moves the popup's progress line on (only for the post in progress). */
async function setPhase(phase: ProgressPhase, uploadAttempt = 0): Promise<void> {
  const { progress } = await loadSettings();
  if (progress) await saveSettings({ progress: { ...progress, phase, uploadAttempt } });
}

/**
 * The round's summary for the popup: how many of the drop's posts are in TikTok, and every post
 * that failed (with its reason in plain Dutch). Best effort: Ellie unreachable = no summary.
 */
async function finishRound(mode: PostMode, stoppedBecause: string | null): Promise<void> {
  try {
    const { posts } = await ellie.status();
    const problems = (status: string) => posts.filter((p) => p.status === status).map((p) => ({ productName: p.productName, reason: plainReason(status === 'unconfirmed' ? 'unconfirmed' : p.step, p.error) }));
    const summary: RoundSummary = {
      at: new Date().toISOString(),
      mode,
      scheduled: posts.filter((p) => p.status === 'scheduled').length,
      drafts: posts.filter((p) => p.status === 'draft').length,
      failed: problems('failed'),
      unconfirmed: problems('unconfirmed'),
      stoppedBecause,
    };
    await saveSettings({ summary });
  } catch {
    // The log still says what happened.
  }
}

/** Keeps the extension's own Studio tab working off screen (awake.ts); a failure is logged once per tab. */
async function awakeTab(tabId: number): Promise<AwakeTab> {
  const awake = await keepTabAwake(tabId);
  if (awake.problem) await addLog('Het TikTok-tabblad kan niet op de achtergrond doorwerken (heb je op Annuleren geklikt bij de balk bovenin?). Houd het tabblad deze keer in beeld.', 'info');
  return awake;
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

/**
 * Waits until the tab finished loading. The listener alone isn't enough: the tab is created (and the
 * debugger attached) BEFORE this is called, so on a fast computer the page may already be complete and
 * its "complete" event already gone. The tab's current status is checked once the listener is on.
 */
function waitForTab(tabId: number): Promise<void> {
  return new Promise((resolve, reject) => {
    let finished = false;
    const finish = (error?: Error) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(listener);
      if (error) reject(error);
      else resolve();
    };
    // TikTok's page may never report "complete" (a hanging tracker) while the page itself works: after
    // the wait, go on as long as the tab is still there; pingTab then decides (the content script
    // answers once the page can be driven).
    const timer = setTimeout(() => {
      chrome.tabs.get(tabId).then(
        () => finish(),
        () => finish(new Error('TikTok Studio didn’t load')),
      );
    }, 45_000);
    const listener = (id: number, info: { status?: string }) => {
      if (id === tabId && info.status === 'complete') finish();
    };
    chrome.tabs.onUpdated.addListener(listener);
    chrome.tabs.get(tabId).then(
      (tab) => {
        if (tab.status === 'complete') finish();
      },
      () => finish(new Error('The TikTok Studio tab was closed')),
    );
  });
}

/** Waits until the tab's content script answers a ping (it loads a moment after the page). Never sends work. */
async function pingTab(tabId: number): Promise<StudioPage> {
  for (let attempt = 0; attempt < PING_ATTEMPTS; attempt++) {
    const page = await pingOnce(tabId);
    if (page) return page;
    await sleep(PING_INTERVAL_MS);
  }
  throw new Error('The Studio page didn’t answer (is the extension allowed on tiktok.com?)');
}

async function pingOnce(tabId: number): Promise<StudioPage | null> {
  const request: PingRequest = { type: 'ping' };
  try {
    const answer = (await withTimeout(chrome.tabs.sendMessage(tabId, request) as Promise<PingAnswer>, 3000)) as PingAnswer | null;
    return answer?.page ?? null;
  } catch {
    return null;
  }
}

/**
 * Sends the post to the tab exactly ONCE (a resend after a reload would make it twice). When the
 * answer doesn't come, or isn't a success, after the content script announced its final click,
 * the tab is watched: did TikTok leave the form (saved) or not (unconfirmed)?
 */
async function sendScheduleOnce(tabId: number, request: ScheduleRequest): Promise<StepResult> {
  const taskId = request.task.id;
  let answer: StepResult | null = null;
  let lost = 'TikTok Studio didn’t finish in time';
  try {
    answer = (await withTimeout(chrome.tabs.sendMessage(tabId, request) as Promise<StepResult>, TASK_TIMEOUT_MS)) as StepResult | null;
  } catch (error) {
    lost = `Contact with the Studio tab was lost (${messageOf(error)})`;
  }
  const click = finalClicks.get(taskId) ?? null;
  if (answer && (answer.outcome === 'scheduled' || answer.outcome === 'tested' || !click)) return answer;
  if (!answer && !click) return lost.startsWith('TikTok Studio didn’t finish') ? { outcome: 'failed', step: 'timeout', error: lost } : { outcome: 'blocked', step: 'tab', error: lost };
  return outcomeAfterLostContact(click, await watchForLeftForm(tabId), lost);
}

/** True once the tab left the filled-in form within LOST_CONTACT_WAIT_MS. */
async function watchForLeftForm(tabId: number): Promise<boolean> {
  const until = Date.now() + LOST_CONTACT_WAIT_MS;
  while (Date.now() < until) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab) return false;
    if (tab.status === 'complete' && leftForm(tab.url, onUploadForm(tab.url) ? await pingOnce(tabId) : null)) return true;
    await sleep(1000);
  }
  return false;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([promise, new Promise<null>((resolve) => setTimeout(() => resolve(null), ms))]);
}

