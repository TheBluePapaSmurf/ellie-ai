import type { PopupMessage, PopupState } from './messages';

/** The toolbar popup: connection, on/off, test mode, "check now" and the recent log. */
const app = document.getElementById('app')!;

async function send(message: PopupMessage): Promise<PopupState> {
  return (await chrome.runtime.sendMessage(message)) as PopupState;
}

function escape(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function render(state: PopupState) {
  if (!state.connected) {
    app.innerHTML = `
      <p>Niet gekoppeld aan Ellie.</p>
      <p class="muted">Open de koppelpagina, terwijl je in Ellie bent ingelogd als admin.</p>
      <button class="primary" id="connect">Koppelen</button>`;
    document.getElementById('connect')!.onclick = () => void chrome.tabs.create({ url: `${state.appUrl}/admin/extension/connect` });
    return;
  }
  const log = state.log
    .map((line) => `<li><span class="${line.tone === 'ok' ? 'ok' : line.tone === 'bad' ? 'bad' : ''}">${escape(line.text)}</span><span class="muted">${new Date(line.at).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' })}</span></li>`)
    .join('');
  app.innerHTML = `
    <label><input type="checkbox" id="enabled" ${state.enabled ? 'checked' : ''}/> Automatisch inplannen</label>
    <label><input type="checkbox" id="test" ${state.testMode ? 'checked' : ''}/> Testmodus (stopt vóór “Schedule”)</label>
    <div class="row">
      <button class="primary" id="run" ${state.busy ? 'disabled' : ''}>${state.busy ? 'Bezig…' : 'Nu controleren'}</button>
      <button id="disconnect">Ontkoppelen</button>
    </div>
    <p class="muted">Log in op TikTok in deze Chrome. Ellie plant alleen in; er wordt nooit direct gepost.</p>
    <ul>${log || '<li class="muted">Nog niets gedaan.</li>'}</ul>`;
  (document.getElementById('enabled') as HTMLInputElement).onchange = (e) => void send({ type: 'set-enabled', enabled: (e.target as HTMLInputElement).checked }).then(render);
  (document.getElementById('test') as HTMLInputElement).onchange = (e) => void send({ type: 'set-test-mode', testMode: (e.target as HTMLInputElement).checked }).then(render);
  document.getElementById('run')!.onclick = () => void send({ type: 'run-now' }).then(render);
  document.getElementById('disconnect')!.onclick = () => void send({ type: 'disconnect' }).then(render);
}

void send({ type: 'state' }).then(render);
setInterval(() => void send({ type: 'state' }).then(render), 3000);
