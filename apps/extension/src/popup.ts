import { EXTENSION_CONNECT_PATH } from '@ellie/mod-post-scheduler/contracts/extension';
import type { MusicSource, PopupMessage, PopupState, PostMode, ShopState } from './messages';
import { isRunning, shopBlockHtml } from './shop-view';

/** The toolbar popup: connection, on/off, test mode, "check now", the recent log and the TikTok Shop import. */
const app = document.getElementById('app')!;
let shopShown = false;
const shopSection = document.getElementById('shop')!;

async function send(message: PopupMessage): Promise<PopupState> {
  return (await chrome.runtime.sendMessage(message)) as PopupState;
}

async function sendShop(message: PopupMessage): Promise<ShopState> {
  return (await chrome.runtime.sendMessage(message)) as ShopState;
}

function escape(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** How posts are handled. */
const MODES: [PostMode, string][] = [
  ['schedule', 'Inplannen in TikTok'],
  ['draft', 'Opslaan als concept (eerst zelf controleren)'],
];

function roundText(round: NonNullable<PopupState['round']>): string {
  const since = new Date(round.startedAt).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' });
  return `Bezig sinds ${since}: de nieuwste drop wordt ${round.mode === 'draft' ? 'als concept opgeslagen' : 'ingepland'}. Posts die nog gemaakt worden volgen zodra ze klaar zijn; daarna stopt de extensie vanzelf.`;
}

/** Where the sound comes from; only tracks TikTok marks as royalty-free for commercial use. */
const MUSIC_SOURCES: [MusicSource, string][] = [
  ['recommended', 'Aanbevolen (anders top 50 royaltyvrij)'],
  ['library', 'Top 50 royaltyvrij'],
];

function render(state: PopupState) {
  if (!state.connected) {
    app.innerHTML = `
      <p>Niet gekoppeld aan Ellie.</p>
      <p class="muted">Open de koppelpagina, terwijl je in Ellie bent ingelogd.</p>
      <button class="primary" id="connect">Koppelen</button>`;
    document.getElementById('connect')!.onclick = () => void chrome.tabs.create({ url: `${state.appUrl}${EXTENSION_CONNECT_PATH}` });
    shopSection.innerHTML = '';
    shopShown = false;
    return;
  }
  // Once per connection: the shop block polls by itself (only while an import runs), so the 3-second
  // refresh of the scheduler state never rebuilds its buttons under the cursor.
  if (!shopShown) {
    shopShown = true;
    void refreshShop(state.appUrl);
  }
  const log = state.log
    .map((line) => `<li><span class="${line.tone === 'ok' ? 'ok' : line.tone === 'bad' ? 'bad' : ''}">${escape(line.text)}</span><span class="muted">${new Date(line.at).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' })}</span></li>`)
    .join('');
  const working = state.automatic || state.round !== null;
  app.innerHTML = `
    <div class="status ${working ? 'on' : ''}">
      <span>${state.round ? escape(roundText(state.round)) : state.automatic ? 'Automatisch: de extensie start de drop en plant de posts zelf in.' : 'De extensie doet niets uit zichzelf.'}</span>
      ${working ? '<button id="stop">Stoppen</button>' : ''}
    </div>
    <fieldset>
      <legend>Wanneer</legend>
      <label><input type="radio" name="when" value="manual" ${state.automatic ? '' : 'checked'}/> Alleen als ik op een knop klik</label>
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
      <legend>Nieuwste Daily Drop</legend>
      <div class="row">
        <button class="primary" id="plan-now" ${state.round ? 'disabled' : ''}>Drop nu inplannen</button>
        <button id="draft-now" ${state.round ? 'disabled' : ''}>Drop nu als concept</button>
      </div>
      <p class="muted">Plant alleen deze drop, voor morgen: wat klaar is meteen, de rest zodra het klaar is. Mislukte posts worden opnieuw geprobeerd. Daarna stopt de extensie.</p>
    </fieldset>
    <label><input type="checkbox" id="slow" ${state.slowUpload ? 'checked' : ''}/> Rustig uploaden (voor tragere computers)</label>
    <label><input type="checkbox" id="test" ${state.testMode ? 'checked' : ''}/> Testmodus (stopt vóór “Schedule”)</label>
    <div class="row">
      <button id="run" ${state.busy ? 'disabled' : ''}>${state.busy ? 'Bezig…' : state.automatic ? 'Nu controleren' : 'Drop van vandaag starten'}</button>
      <button id="showcase" ${state.busy ? 'disabled' : ''}>Showcase ophalen</button>
      <button id="disconnect">Ontkoppelen</button>
    </div>
    <p class="muted">Log in op TikTok in deze Chrome, met het account waarop je wilt plannen. Ellie plant alleen in of slaat op als concept; er wordt nooit direct gepost.${state.automatic ? '' : ' “Drop van vandaag starten” leest eerst je showcase en laat Ellie de drop van vandaag maken (als dat nog niet gebeurd is).'}</p>
    <ul>${log || '<li class="muted">Nog niets gedaan.</li>'}</ul>`;
  for (const input of document.querySelectorAll<HTMLInputElement>('input[name="when"]')) {
    input.onchange = () => void send({ type: 'set-automatic', automatic: input.value === 'auto' }).then(render);
  }
  const stop = document.getElementById('stop');
  if (stop) stop.onclick = () => void send({ type: 'stop' }).then(render);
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
  document.getElementById('run')!.onclick = () => void send({ type: 'run-now' }).then(render);
  document.getElementById('plan-now')!.onclick = () => void send({ type: 'plan-now', postMode: 'schedule' }).then(render);
  document.getElementById('draft-now')!.onclick = () => void send({ type: 'plan-now', postMode: 'draft' }).then(render);
  document.getElementById('showcase')!.onclick = () => void send({ type: 'showcase-sync' }).then(render);
  document.getElementById('disconnect')!.onclick = () => void send({ type: 'disconnect' }).then(render);
}

void send({ type: 'state' }).then(render);
setInterval(() => void send({ type: 'state' }).then(render), 3000);

// ---- TikTok Shop: connect (in Ellie) and import products ----

let confirming = false;
let poll: ReturnType<typeof setTimeout> | null = null;

async function refreshShop(appUrl: string, next?: Promise<ShopState>) {
  renderShop(await (next ?? sendShop({ type: 'shop-state' })), appUrl);
}

function renderShop(shop: ShopState, appUrl: string) {
  shopSection.innerHTML = shopBlockHtml(shop, confirming, escape);
  const on = (id: string, handler: () => void) => {
    const button = document.getElementById(id);
    if (button) button.onclick = handler;
  };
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
    void refreshShop(appUrl, sendShop({ type: 'shop-import' }));
  });
  // While the worker imports, follow its counts (the import goes on when the popup closes).
  if (poll) clearTimeout(poll);
  poll = isRunning(shop.latest) ? setTimeout(() => void refreshShop(appUrl), 2000) : null;
}
