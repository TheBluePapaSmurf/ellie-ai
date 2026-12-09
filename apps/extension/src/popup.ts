import { EXTENSION_CONNECT_PATH, accountMismatchText, sameTikTokAccount, type DropOverviewDto } from '@ellie/mod-post-scheduler/contracts/extension';
import type { AccountCheck, MusicSource, PopupMessage, PopupState, PostMode, ShopState } from './messages';
import { HELP_SCREENS, WHILE_PLANNING_TEXT, dayText, dropStatusText, progressText, summaryHtml, timeText, whoHtml } from './popup-view';
import { durationText } from './reasons';
import { isRunning, shopBlockHtml } from './shop-view';

/**
 * The toolbar popup, for someone who has never used it: who is connected (Ellie + TikTok), one
 * main button "Inplannen naar TikTok" with a confirmation screen first, progress while it works,
 * a summary afterwards. Everything else sits under "Meer instellingen" (closed by default).
 */
const app = document.getElementById('app')!;
const shopSection = document.getElementById('shop')!;
let shopShown = false;

type View = { name: 'main' } | { name: 'confirm'; check: AccountCheck | null; overview: DropOverviewDto | null; error: string | null; confirmed: boolean; changing: boolean } | { name: 'help'; screen: number };
let view: View = { name: 'main' };
let moreOpen = false;
let overview: DropOverviewDto | null = null;
let overviewAt = 0;
let last: PopupState | null = null;

async function send<T = PopupState>(message: PopupMessage): Promise<T> {
  const answer = (await chrome.runtime.sendMessage(message)) as T | { error: string };
  if (answer && typeof answer === 'object' && 'error' in answer && typeof answer.error === 'string') throw new Error(answer.error);
  return answer as T;
}

function escape(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

const MODES: [PostMode, string][] = [
  ['schedule', 'Inplannen in TikTok'],
  ['draft', 'Opslaan als concept (eerst zelf controleren)'],
];

const MUSIC_SOURCES: [MusicSource, string][] = [
  ['recommended', 'Aanbevolen (anders top 50 royaltyvrij)'],
  ['library', 'Top 50 royaltyvrij'],
];

function on(id: string, handler: () => void) {
  const el = document.getElementById(id);
  if (el) el.onclick = handler;
}

async function refreshOverview(force = false) {
  if (!force && Date.now() - overviewAt < 60_000) return;
  overviewAt = Date.now();
  try {
    overview = await send<DropOverviewDto>({ type: 'overview' });
  } catch {
    overview = null;
  }
}

function render(state: PopupState) {
  last = state;
  if (!state.connected) {
    app.innerHTML = `
      <p>Deze extensie is nog niet gekoppeld aan je Ellie-account.</p>
      <p class="muted">Log in Chrome in op je eigen Ellie-account en klik dan op Koppelen.</p>
      <button class="primary big" id="connect">Koppelen</button>`;
    on('connect', () => void chrome.tabs.create({ url: `${state.appUrl}${EXTENSION_CONNECT_PATH}` }));
    shopSection.innerHTML = '';
    shopShown = false;
    return;
  }
  if (!state.onboarded && view.name === 'main') view = { name: 'help', screen: 0 };
  if (!shopShown) {
    shopShown = true;
    void refreshShop(state.appUrl);
  }
  const who = whoHtml(state, escape);
  if (view.name === 'help') return renderHelp(who, view.screen);
  if (view.name === 'confirm') return renderConfirm(state, who, view);
  renderMain(state, who);
}

function renderMain(state: PopupState, who: string) {
  const working = state.round !== null || (state.busy && state.progress !== null);
  // Stop was pressed: no round and not automatic, but the running post is still being finished.
  const stopping = state.round === null && !state.automatic && state.busy;
  const status = overview ? `<p class="status">${escape(dropStatusText(overview))}</p>` : '';
  const problem = state.accountProblem
    ? `<div class="card warn"><p>${escape(state.accountProblem)}</p><button id="change-account">TikTok-account controleren of wijzigen</button></div>`
    : '';
  const progress = working
    ? `<div class="card on">
        <p><strong>${escape(state.progress ? progressText(state.progress) : state.round ? 'Wachten op posts die nog gemaakt worden…' : 'Bezig…')}</strong></p>
        ${state.progress ? `<p class="muted">${escape(state.progress.productName)}</p>` : ''}
        <p class="muted">${escape(WHILE_PLANNING_TEXT)}</p>
        ${stopping ? '<p><strong>Wordt gestopt</strong> <span class="muted">– de post die nu bezig is wordt nog afgemaakt, daarna niets meer.</span></p>' : '<button id="stop">Stoppen</button>'}
      </div>`
    : `<button class="primary big" id="plan" ${state.busy ? 'disabled' : ''}>Inplannen naar TikTok</button>`;
  const summary = !working && state.summary ? summaryHtml(state.summary, escape) : '';
  const log = state.log
    .map((line) => `<li><span class="${line.tone === 'ok' ? 'ok' : line.tone === 'bad' ? 'bad' : ''}">${escape(line.text)}</span><span class="muted">${new Date(line.at).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' })}</span></li>`)
    .join('');
  app.innerHTML = `
    ${who}
    ${problem}
    ${status}
    ${progress}
    ${summary}
    <div class="row"><button id="help" class="link">Hulp</button></div>
    <details id="more" ${moreOpen ? 'open' : ''}>
      <summary>Meer instellingen</summary>
      <fieldset>
        <legend>Wanneer</legend>
        <label><input type="radio" name="when" value="manual" ${state.automatic ? '' : 'checked'}/> Alleen als ik op “Inplannen naar TikTok” klik</label>
        <label><input type="radio" name="when" value="auto" ${state.automatic ? 'checked' : ''}/> Automatisch, elke dag (start de drop en plant alles in)</label>
      </fieldset>
      <fieldset>
        <legend>Hoe</legend>
        ${MODES.map(([mode, label]) => `<label><input type="radio" name="mode" value="${mode}" ${state.postMode === mode ? 'checked' : ''}/> ${label}</label>`).join('')}
      </fieldset>
      <fieldset>
        <legend>Muziek</legend>
        <label><input type="checkbox" id="music" ${state.music ? 'checked' : ''}/> Voeg een royaltyvrij nummer toe (vrij voor commercieel gebruik)</label>
        ${MUSIC_SOURCES.map(([source, label]) => `<label><input type="radio" name="music-source" value="${source}" ${state.musicSource === source ? 'checked' : ''} ${state.music ? '' : 'disabled'}/> ${label}</label>`).join('')}
      </fieldset>
      <fieldset>
        <legend>Deze computer</legend>
        <label><input type="checkbox" id="slow" ${state.slowUpload ? 'checked' : ''}/> Rustig uploaden (voor tragere computers)</label>
        <label><input type="checkbox" id="test" ${state.testMode ? 'checked' : ''}/> Testmodus (vult één post in en stopt vóór het inplannen)</label>
      </fieldset>
      <fieldset>
        <legend>Overig</legend>
        <div class="row">
          <button id="run" ${state.busy ? 'disabled' : ''}>Drop van vandaag starten</button>
          <button id="showcase" ${state.busy ? 'disabled' : ''}>Showcase ophalen</button>
        </div>
        <div class="row">
          <button id="change-account-more">TikTok-account wijzigen</button>
          <button id="disconnect">Ontkoppelen van Ellie</button>
        </div>
        <p class="muted">“Drop van vandaag starten” leest eerst je showcase en laat Ellie de drop van vandaag maken, als dat nog niet gebeurd is.</p>
      </fieldset>
      <fieldset>
        <legend>Logboek</legend>
        <ul class="log">${log || '<li class="muted">Nog niets gedaan.</li>'}</ul>
      </fieldset>
    </details>`;
  const more = document.getElementById('more') as HTMLDetailsElement;
  more.ontoggle = () => {
    moreOpen = more.open;
  };
  on('plan', () => void openConfirm(false));
  on('change-account', () => void openConfirm(true));
  on('change-account-more', () => void openConfirm(true));
  on('stop', () => void send({ type: 'stop' }).then(render));
  on('retry-failed', () => void openConfirm(false));
  on('help', () => {
    view = { name: 'help', screen: 0 };
    render(state);
  });
  for (const input of document.querySelectorAll<HTMLInputElement>('input[name="when"]')) {
    input.onchange = () => void send({ type: 'set-automatic', automatic: input.value === 'auto' }).then(render);
  }
  for (const input of document.querySelectorAll<HTMLInputElement>('input[name="mode"]')) {
    input.onchange = () => void send({ type: 'set-post-mode', postMode: input.value as PostMode }).then(render);
  }
  const musicSource = () => (document.querySelector<HTMLInputElement>('input[name="music-source"]:checked')?.value as MusicSource | undefined) ?? state.musicSource;
  const music = document.getElementById('music') as HTMLInputElement;
  music.onchange = () => void send({ type: 'set-music', music: music.checked, musicSource: musicSource() }).then(render);
  for (const input of document.querySelectorAll<HTMLInputElement>('input[name="music-source"]')) {
    input.onchange = () => void send({ type: 'set-music', music: music.checked, musicSource: input.value as MusicSource }).then(render);
  }
  (document.getElementById('slow') as HTMLInputElement).onchange = (e) => void send({ type: 'set-slow-upload', slowUpload: (e.target as HTMLInputElement).checked }).then(render);
  (document.getElementById('test') as HTMLInputElement).onchange = (e) => void send({ type: 'set-test-mode', testMode: (e.target as HTMLInputElement).checked }).then(render);
  on('run', () => void send({ type: 'run-now' }).then(render));
  on('showcase', () => void send({ type: 'showcase-sync' }).then(render));
  on('disconnect', () => {
    if (confirm('Deze extensie loskoppelen van je Ellie-account? Je kunt daarna opnieuw koppelen.')) void send({ type: 'disconnect' }).then(render);
  });
}

/** The confirmation screen: both accounts, what will be planned, for when, how long. Only then Start. */
async function openConfirm(changing: boolean) {
  view = { name: 'confirm', check: null, overview: null, error: null, confirmed: false, changing };
  if (last) render(last);
  try {
    const [check] = await Promise.all([send<AccountCheck>({ type: 'check-account' }), refreshOverview(true)]);
    if (view.name !== 'confirm') return;
    view = { ...view, check, overview };
  } catch (error) {
    if (view.name !== 'confirm') return;
    view = { ...view, error: error instanceof Error ? error.message : String(error) };
  }
  if (last) render(last);
}

function renderConfirm(state: PopupState, who: string, v: Extract<View, { name: 'confirm' }>) {
  if (!v.check && !v.error) {
    app.innerHTML = `${who}<div class="card"><p>Accounts en drop controleren… <span class="muted">(TikTok Studio gaat even open in een tabblad op de achtergrond)</span></p></div><button id="cancel">Annuleren</button>`;
    on('cancel', () => close());
    return;
  }
  if (v.error || !v.check) {
    app.innerHTML = `${who}<div class="card warn"><p>Ellie gaf geen antwoord: ${escape(v.error ?? '')}</p></div><div class="row"><button id="again">Opnieuw</button><button id="cancel">Annuleren</button></div>`;
    on('again', () => void openConfirm(v.changing));
    on('cancel', () => close());
    return;
  }
  const { check } = v;
  const seen = check.seen;
  const linked = check.linked;
  const same = Boolean(seen && linked && sameTikTokAccount(seen.handle, linked.handle));
  let account: string;
  let accountOk = false;
  if (!seen) {
    account = `<p class="bad">${escape(check.error ?? 'Ellie kan niet zien op welk TikTok-account je bent ingelogd.')}</p><button id="again">Opnieuw controleren</button>`;
  } else if (same && !v.changing) {
    account = `<p>@${escape(seen.handle)}${seen.displayName ? ` <span class="muted">(${escape(seen.displayName)})</span>` : ''} <span class="ok">✓ hoort bij dit Ellie-account</span></p>`;
    accountOk = true;
  } else if (same) {
    account = `<p>@${escape(seen.handle)} <span class="ok">✓ hoort al bij dit Ellie-account</span></p>
      <p class="muted">Wil je voor een ander TikTok-account inplannen? Log in TikTok Studio in op dat account en open dit scherm opnieuw.</p>
      <button id="unlink">TikTok-account loskoppelen</button>`;
    accountOk = true;
  } else if (!linked) {
    account = `<p>@${escape(seen.handle)}${seen.displayName ? ` <span class="muted">(${escape(seen.displayName)})</span>` : ''}</p>
      <label class="confirm"><input type="checkbox" id="confirm-account" ${v.confirmed ? 'checked' : ''}/> Ja, TikTok-account @${escape(seen.handle)} hoort bij dit Ellie-account${check.ellie ? ` (${escape(check.ellie.email)})` : ''}.</label>`;
    accountOk = v.confirmed;
  } else {
    account = `<p class="bad">${escape(accountMismatchText(seen.handle, linked.handle))}</p>
      <label class="confirm"><input type="checkbox" id="confirm-account" ${v.confirmed ? 'checked' : ''}/> Ik wil voortaan voor @${escape(seen.handle)} inplannen met dit Ellie-account (in plaats van @${escape(linked.handle)}).</label>`;
    accountOk = v.confirmed;
  }
  const o = v.overview;
  const posts = o ? o.toPlan : 0;
  const plan =
    o && o.runId
      ? `<dl>
          <dt>Posts</dt><dd>${posts}${o.inProgress ? ` <span class="muted">(+ ${o.inProgress} die nog gemaakt worden; die volgen zodra ze klaar zijn)</span>` : ''}</dd>
          <dt>Voor</dt><dd>${o.planDate ? escape(dayText(o.planDate)) : '—'}</dd>
          <dt>Tijden</dt><dd>${o.firstAt && o.lastAt ? `eerste om ${timeText(o.firstAt, o.timezone)}, laatste om ${timeText(o.lastAt, o.timezone)}` : '—'}</dd>
          <dt>Hoe</dt><dd>${state.postMode === 'draft' ? 'als concept opslaan (je plant ze zelf in)' : 'inplannen; TikTok plaatst ze op de tijd'}</dd>
          <dt>Duur</dt><dd>${escape(durationText(posts + o.inProgress, state.slowUpload))}</dd>
        </dl>${o.failed ? `<p class="muted">Daarvan ${o.failed} die eerder mislukten: die worden opnieuw geprobeerd.</p>` : ''}`
      : '<p class="muted">Er is nog geen drop om in te plannen. Je kunt toch starten: de extensie wacht tot de posts klaar zijn.</p>';
  const nothing = Boolean(o && o.runId && posts === 0 && o.inProgress === 0);
  app.innerHTML = `
    <h2>Inplannen naar TikTok</h2>
    <dl><dt>Ellie-account</dt><dd>${check.ellie ? `${escape(check.ellie.name)} <span class="muted">(${escape(check.ellie.email)})</span>` : '—'}</dd></dl>
    <div class="card"><p class="label">TikTok-account</p>${account}</div>
    ${v.changing && accountOk ? '' : plan}
    ${nothing ? '<p class="ok">Alles van deze drop is al ingepland.</p>' : ''}
    <p class="muted">${escape(WHILE_PLANNING_TEXT)}</p>
    <div class="row">
      <button class="primary" id="start" ${accountOk && !nothing && !(v.changing && same) ? '' : 'disabled'}>Start</button>
      <button id="cancel">Annuleren</button>
    </div>`;
  const box = document.getElementById('confirm-account') as HTMLInputElement | null;
  if (box)
    box.onchange = () => {
      view = { ...v, confirmed: box.checked };
      render(state);
    };
  on('again', () => void openConfirm(v.changing));
  on('cancel', () => close());
  on('unlink', () => {
    if (confirm('Het TikTok-account loskoppelen? Bij de volgende keer inplannen bevestig je opnieuw welk account bij dit Ellie-account hoort.')) {
      void send({ type: 'unlink-account' }).then(() => openConfirm(true));
    }
  });
  on('start', () => void start(state, check));
}

async function start(state: PopupState, check: AccountCheck) {
  const seen = check.seen!;
  try {
    if (!check.linked || !sameTikTokAccount(seen.handle, check.linked.handle)) await send({ type: 'link-account', handle: seen.handle, displayName: seen.displayName });
    const next = await send({ type: 'plan-now', postMode: state.postMode });
    view = { name: 'main' };
    overviewAt = 0;
    render(next);
  } catch (error) {
    view = { name: 'confirm', check, overview, error: error instanceof Error ? error.message : String(error), confirmed: false, changing: false };
    render(state);
  }
}

function close() {
  view = { name: 'main' };
  if (last) render(last);
}

function renderHelp(who: string, screen: number) {
  const page = HELP_SCREENS[screen]!;
  const lastScreen = screen === HELP_SCREENS.length - 1;
  app.innerHTML = `
    ${who}
    <div class="card help">
      <p class="muted">${screen + 1} van ${HELP_SCREENS.length}</p>
      <h2>${escape(page.title)}</h2>
      <p>${escape(page.body)}</p>
    </div>
    <div class="row">
      ${screen > 0 ? '<button id="back">Vorige</button>' : ''}
      <button class="primary" id="next">${lastScreen ? 'Begrepen' : 'Volgende'}</button>
    </div>`;
  on('back', () => {
    view = { name: 'help', screen: screen - 1 };
    if (last) render(last);
  });
  on('next', () => {
    if (!lastScreen) {
      view = { name: 'help', screen: screen + 1 };
      if (last) render(last);
      return;
    }
    view = { name: 'main' };
    void send({ type: 'onboarded' }).then(render);
  });
}

async function tick() {
  const state = await send({ type: 'state' });
  // The confirmation and help screens keep what the user is doing; only the main screen refreshes.
  if (view.name !== 'main') {
    last = state;
    return;
  }
  if (state.connected) await refreshOverview(state.round !== null);
  render(state);
}

void tick();
setInterval(() => void tick(), 3000);

// ---- TikTok Shop: connect (in Ellie) and import products ----

let confirming = false;
let poll: ReturnType<typeof setTimeout> | null = null;

async function refreshShop(appUrl: string, next?: Promise<ShopState>) {
  renderShop(await (next ?? send<ShopState>({ type: 'shop-state' })), appUrl);
}

function renderShop(shop: ShopState, appUrl: string) {
  const html = shopBlockHtml(shop, confirming, escape);
  shopSection.innerHTML = html ? `<details ${isRunning(shop.latest) || confirming ? 'open' : ''}><summary>TikTok Shop</summary>${html}</details>` : '';
  // Connecting needs Ellie's own page: TikTok's consent screen returns there with the seller's session.
  const openProducts = () => void chrome.tabs.create({ url: `${appUrl}/products` });
  on('shop-connect', openProducts);
  on('shop-open', openProducts);
  // A notice belongs to the last action: a new click clears it.
  on('shop-import', () => {
    confirming = true;
    renderShop({ ...shop, notice: null }, appUrl);
  });
  on('shop-cancel', () => {
    confirming = false;
    renderShop({ ...shop, notice: null }, appUrl);
  });
  on('shop-confirm', () => {
    confirming = false;
    void refreshShop(appUrl, send<ShopState>({ type: 'shop-import' }));
  });
  // While the worker imports, follow its counts (the import goes on when the popup closes).
  if (poll) clearTimeout(poll);
  poll = isRunning(shop.latest) ? setTimeout(() => void refreshShop(appUrl), 2000) : null;
}
