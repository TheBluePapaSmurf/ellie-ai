import type { ShopImportDto } from '@ellie/mod-products/contracts/extension';
import type { ShopState } from './messages';

/**
 * The popup's TikTok Shop block as HTML (pure, so it's tested without Chrome). Buttons carry ids
 * the popup wires: `shop-connect`, `shop-import`, `shop-confirm`, `shop-cancel`, `shop-open`.
 */

const PROBLEMS: Record<NonNullable<ShopImportDto['error']>, string> = {
  'not-connected': 'Je TikTok Shop is niet meer gekoppeld. Koppel hem opnieuw en importeer nog eens.',
  reconnect: 'De koppeling met je TikTok Shop is verlopen. Koppel opnieuw en importeer nog eens.',
  unavailable: 'TikTok Shop gaf geen antwoord. Probeer het later nog eens.',
  stale: 'De import is halverwege gestopt. Start hem opnieuw: hij gaat verder zonder dubbele producten.',
};

export function isRunning(dto: ShopImportDto | null): boolean {
  return dto?.status === 'queued' || dto?.status === 'running';
}

/** "3 nieuw, 1 bijgewerkt, 5 ongewijzigd" (+ overgeslagen when there are any). */
export function importCounts(dto: ShopImportDto): string {
  const parts = [`${dto.created} nieuw`, `${dto.updated} bijgewerkt`, `${dto.unchanged} ongewijzigd`];
  if (dto.failed > 0) parts.push(`${dto.failed} overgeslagen`);
  return parts.join(', ');
}

export function shopBlockHtml(state: ShopState, confirming: boolean, escape: (text: string) => string): string {
  if (state.error) return `<h2>TikTok Shop</h2><p class="bad">Ellie gaf geen antwoord: ${escape(state.error)}</p>`;
  if (!state.available) return '';
  const demo = state.demo ? '<p class="muted">Demo: een voorbeeldshop, geen echte TikTok-koppeling.</p>' : '';

  if (!state.shopName || state.needsReconnect) {
    return `<h2>TikTok Shop</h2>
      <p class="muted">${state.needsReconnect ? 'De koppeling is verlopen.' : 'Koppel je TikTok Shop om al je producten in één keer naar Ellie te halen.'} Dat gaat in Ellie zelf (TikTok vraagt daar je toestemming).</p>
      ${demo}
      <button class="primary" id="shop-connect">${state.needsReconnect ? 'Opnieuw koppelen in Ellie' : 'Koppel TikTok Shop in Ellie'}</button>`;
  }

  const latest = state.latest;
  const busy = isRunning(latest);
  const action = confirming
    ? `<p>Alle live producten uit ${escape(state.shopName)} importeren? Wat je in Ellie zelf hebt aangepast blijft staan.</p>
       <div class="row"><button class="primary" id="shop-confirm">Ja, importeren</button><button id="shop-cancel">Annuleren</button></div>`
    : `<button class="primary" id="shop-import" ${busy ? 'disabled' : ''}>${busy ? 'Bezig met importeren…' : 'Importeer producten'}</button>`;

  return `<h2>TikTok Shop</h2>
    <p class="ok">Gekoppeld met ${escape(state.shopName)}</p>
    ${demo}
    ${action}
    ${state.notice ? `<p class="bad">${escape(state.notice)}</p>` : ''}
    ${latest ? statusHtml(latest) : ''}`;
}

function statusHtml(dto: ShopImportDto): string {
  if (dto.status === 'queued') return '<p class="muted">Wacht op start…</p>';
  if (dto.status === 'running') return `<p class="muted">Bezig: ${importCounts(dto)}.</p>`;
  const conflicts = dto.conflicts.length;
  const choice =
    conflicts > 0
      ? `<p>${conflicts === 1 ? '1 product vraagt je keuze' : `${conflicts} producten vragen je keuze`}. <button id="shop-open">Open in Ellie</button></p>`
      : '';
  if (dto.status === 'failed') return `<p class="bad">${PROBLEMS[dto.error ?? 'unavailable']}</p>${choice}`;
  return `<p class="ok">Import klaar: ${importCounts(dto)}.</p>${choice}`;
}
