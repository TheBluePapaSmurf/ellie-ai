import type { DropOverviewDto } from '@ellie/mod-post-scheduler/contracts/extension';
import { BROWSER, BROWSER_NAME } from './browser';
import type { ManualRound, PopupState, Progress, ProgressPhase, RoundSummary } from './messages';

/**
 * The popup's texts and blocks as HTML (pure, so they are tested without Chrome). Plain Dutch for
 * someone who has never seen the extension: no technical words, every number explained.
 */

export type Escape = (text: string) => string;

const PHASES: Record<ProgressPhase, string> = {
  opening: 'TikTok Studio openen…',
  account: 'TikTok-account controleren…',
  upload: 'foto’s uploaden…',
  description: 'tekst en hashtags invullen…',
  music: 'muziek kiezen…',
  product: 'product koppelen…',
  time: 'datum en tijd instellen…',
  saving: 'opslaan in TikTok…',
};

/** "Post 3 van 25 – foto’s uploaden…" (+ the upload attempt when TikTok needed another try). */
export function progressText(progress: Progress): string {
  const which = progress.total ? `Post ${progress.index} van ${progress.total}` : `Post ${progress.index}`;
  const retry = progress.phase === 'upload' && progress.uploadAttempt > 1 ? ` (poging ${progress.uploadAttempt} van 3)` : '';
  return `${which} – ${PHASES[progress.phase]}${retry}`;
}

/** Local date as "woensdag 10 december"; "morgen" / "vandaag" in front when it is. */
export function dayText(date: string, today: Date = new Date()): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const at = new Date(Date.UTC(y, m - 1, d, 12));
  const long = at.toLocaleDateString('nl-NL', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
  const local = (offset: number) => {
    const t = new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset);
    return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
  };
  if (date === local(1)) return `morgen (${long})`;
  if (date === local(0)) return `vandaag (${long})`;
  return long;
}

export function timeText(iso: string, timeZone: string | null): string {
  return new Date(iso).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit', ...(timeZone ? { timeZone } : {}) });
}

/** "Drop van vandaag: 25 posts klaar · worden ingepland voor morgen · 0 van 25 ingepland". */
export function dropStatusText(overview: DropOverviewDto, today: Date = new Date()): string {
  if (!overview.runId || !overview.runDate) return 'Er is nog geen drop om in te plannen.';
  const made = dayText(overview.runDate, today).startsWith('vandaag') ? 'Drop van vandaag' : `Drop van ${dayText(overview.runDate, today).replace(/ \(.*\)$/, '')}`;
  const ready = overview.total - overview.inProgress;
  const parts = [
    overview.inProgress > 0 ? `${made}: ${ready} van ${overview.total} posts klaar (de rest wordt nog gemaakt)` : `${made}: ${overview.total} posts klaar`,
    overview.planDate ? `worden ingepland voor ${dayText(overview.planDate, today).replace(/ \(.*\)$/, '')}` : null,
    `${overview.scheduled + overview.drafts} van ${overview.total} ingepland`,
  ];
  return parts.filter(Boolean).join(' · ');
}

/** The summary after a round: how many are in TikTok, and each failure with its reason. */
export function summaryHtml(summary: RoundSummary, escape: Escape): string {
  const inTikTok = summary.scheduled + summary.drafts;
  const lines = [
    `<strong>${inTikTok} ${inTikTok === 1 ? 'post' : 'posts'} ${summary.mode === 'draft' ? 'als concept opgeslagen' : 'ingepland'}</strong>${summary.drafts && summary.mode !== 'draft' ? ` (waarvan ${summary.drafts} als concept)` : ''}`,
    summary.failed.length ? `<span class="bad">${summary.failed.length} mislukt</span>` : null,
    summary.unconfirmed.length ? `<span class="bad">${summary.unconfirmed.length} onzeker: kijk in TikTok Studio</span>` : null,
  ].filter(Boolean);
  const problems = [...summary.failed, ...summary.unconfirmed]
    .map((p) => `<li><span>${escape(p.productName)}</span><span class="muted">${escape(p.reason)}</span></li>`)
    .join('');
  return `
    <div class="card">
      <p>${lines.join(' · ')}</p>
      ${summary.stoppedBecause ? `<p class="bad">${escape(summary.stoppedBecause)}</p>` : ''}
      ${problems ? `<ul class="problems">${problems}</ul>` : ''}
      ${summary.failed.length ? '<button id="retry-failed">Mislukte opnieuw proberen</button>' : ''}
    </div>`;
}

/** Who is connected, always at the top: the Ellie account and the TikTok account in this Chrome. */
export function whoHtml(state: Pick<PopupState, 'account' | 'tiktokSeen'>, escape: Escape): string {
  const ellie = state.account ? `${escape(state.account.ellie.name)} <span class="muted">(${escape(state.account.ellie.email)})</span>` : '<span class="muted">…</span>';
  const linked = state.account?.tiktok?.handle ?? null;
  const seen = state.tiktokSeen?.handle ?? null;
  let tiktok: string;
  if (!seen && !linked) tiktok = '<span class="muted">nog niet gezien</span>';
  else if (!seen) tiktok = `@${escape(linked!)} <span class="muted">(gekoppeld)</span>`;
  else if (!linked) tiktok = `@${escape(seen)} <span class="muted">(nog niet bevestigd)</span>`;
  else if (seen === linked) tiktok = `@${escape(seen)} <span class="ok">✓</span>`;
  else tiktok = `<span class="bad">@${escape(seen)} – dit Ellie-account plant in voor @${escape(linked)}</span>`;
  return `<div class="who"><div><span class="label">Ellie:</span> ${ellie}</div><div><span class="label">TikTok:</span> ${tiktok}</div></div>`;
}

/** The first-time explanation (also behind "Hulp"): three short screens. */
export const HELP_SCREENS: { title: string; body: string }[] = [
  {
    title: 'Wat doet deze extensie?',
    body: 'Ellie maakt elke dag posts voor je producten. Deze extensie zet ze voor je klaar in TikTok Studio: ingepland voor de volgende dag, verspreid over de dag. Er wordt nooit iets direct geplaatst.',
  },
  {
    title: 'Voor je begint',
    body: `Gebruik een eigen ${BROWSER_NAME}-profiel. Wees daarin ingelogd op je eigen Ellie-account én op je eigen TikTok-account. Bovenaan de extensie zie je altijd welke twee accounts samen inplannen. De eerste keer bevestig je dat ze bij elkaar horen.`,
  },
  {
    title: 'Inplannen',
    body:
      BROWSER === 'firefox'
        ? 'Klik op “Inplannen naar TikTok”, controleer wat er gaat gebeuren en klik op Start. De extensie opent TikTok Studio in een eigen venster: laat dat venster open en in beeld tot de extensie klaar is (niet minimaliseren). Firefox pauzeert TikTok in een venster dat niet in beeld is.'
        : 'Klik op “Inplannen naar TikTok”, controleer wat er gaat gebeuren en klik op Start. De extensie opent TikTok Studio in een eigen tabblad: laat dat tabblad met rust. Chrome toont dan bovenin een balk “… is foutopsporing aan het uitvoeren”. Dat is normaal: zo kan de extensie ook verder als het tabblad niet in beeld is. Klik in die balk niet op Annuleren.',
  },
];

/** Shown while planning: what the debugger bar means, so nobody clicks Cancel in a fright. */
export const WHILE_PLANNING_TEXT =
  BROWSER === 'firefox'
    ? 'Laat het TikTok-venster open en in beeld tot de extensie klaar is (niet minimaliseren): Firefox pauzeert TikTok in een venster dat niet in beeld is.'
    : 'Laat het TikTok-tabblad met rust tot de extensie klaar is. Zie je bovenin Chrome “Ellie – TikTok Studio scheduler is foutopsporing aan het uitvoeren”? Dat is normaal en veilig: zo werkt TikTok ook als het tabblad niet in beeld is. Klik in die balk niet op Annuleren.';

/**
 * "Post 3 van 25": a post tried again (after a crash, or a failed one on retry) keeps its number,
 * and the total never shows less than the post number (posts finished during the round add up).
 */
export function postNumber(round: ManualRound | null | undefined, taskId: string): { index: number; total: number | null } {
  const ids = round?.handledIds ?? [];
  const seen = ids.indexOf(taskId);
  const index = seen >= 0 ? seen + 1 : ids.length + 1;
  const total = round?.planned ?? null;
  return { index, total: total === null ? null : Math.max(total, index) };
}
