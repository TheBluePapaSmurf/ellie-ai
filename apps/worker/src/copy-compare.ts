import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * `pnpm copy:compare --a=baseline --b=candidate` — writes eval/runs/copy-compare-<a>-vs-<b>.html: a
 * BLIND side-by-side sheet of two `copy:eval` runs (carousel slides as cards, headline lists).
 * Sides are shuffled per case (fixed), you vote per criterion, "Reveal" shows which run won and the
 * automatic review notes. Votes stay in the browser (localStorage) and can be exported as JSON.
 */
const RUNS = join(__dirname, '..', '..', '..', 'eval', 'runs');

interface CopyCase {
  id: string;
  product: string;
  language: string;
  kind: 'carousel' | 'headlines';
  output: unknown;
  calls: number;
  finalNotes: string[];
}
interface CopyRun {
  label: string;
  writer: string;
  versions: { planner: string; headlines: string };
  model: string;
  fake: boolean;
  cases: Record<string, CopyCase>;
}

const arg = (name: string) => process.argv.slice(2).find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);

function load(label: string): CopyRun {
  const path = join(RUNS, `copy-${label}.json`);
  if (!existsSync(path)) throw new Error(`No copy run '${label}' (expected ${path}). Run pnpm copy:eval --label=${label} first.`);
  return JSON.parse(readFileSync(path, 'utf8')) as CopyRun;
}

function main() {
  const [la, lb] = [arg('a'), arg('b')];
  if (!la || !lb) throw new Error('Usage: pnpm copy:compare --a=baseline --b=candidate');
  const [a, b] = [load(la), load(lb)];
  const side = (c: CopyCase) => ({ output: c.output, notes: c.finalNotes, calls: c.calls });
  const cases = Object.values(a.cases)
    .filter((c) => c.output && b.cases[c.id]?.output)
    .sort((x, y) => x.id.localeCompare(y.id))
    .map((c) => {
      const other = b.cases[c.id]!;
      // Fixed per case and pair, so reopening the sheet shows the same sides.
      const aLeft = createHash('sha256').update(`${la}|${lb}|${c.id}`).digest()[0]! % 2 === 0;
      return {
        id: c.id,
        kind: c.kind,
        title: `${c.product} · ${c.language} · ${c.kind === 'carousel' ? 'carousel' : 'headlines'}`,
        leftRun: aLeft ? 'A' : 'B',
        left: aLeft ? side(c) : side(other),
        right: aLeft ? side(other) : side(c),
      };
    });
  if (cases.length === 0) throw new Error('The two runs have no finished cases in common.');
  const missing = Object.keys(a.cases).length + Object.keys(b.cases).length - 2 * cases.length;
  const meta = (r: CopyRun) => ({ label: r.label, writer: r.writer, versions: r.versions, model: r.model, fake: r.fake });
  const data = { key: `ellie-copy-eval:${la}:${lb}`, a: meta(a), b: meta(b), cases };
  const out = join(RUNS, `copy-compare-${la}-vs-${lb}.html`);
  writeFileSync(out, html(data));
  console.warn(`[copy-compare] ${cases.length} cases${missing > 0 ? ` (${missing} not in both runs, skipped)` : ''} → ${out}`);
}

function html(data: unknown): string {
  // JSON inside <script>: escape "<" so model text can never close the tag. All copy is set via textContent.
  const json = JSON.stringify(data).replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Ellie tekstvergelijking</title>
<style>
:root{--bg:#f6f5f2;--card:#fff;--ink:#1d1b18;--muted:#6b665e;--line:#e4e0d8;--a:#2f6fdf;--b:#d9472b;--pick:#1d1b18;--slide:#faf8f4}
@media (prefers-color-scheme:dark){:root{--bg:#141311;--card:#1e1c19;--ink:#f1eee8;--muted:#a39d92;--line:#34312c;--pick:#f1eee8;--slide:#26231f}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.45 system-ui,sans-serif}
header{position:sticky;top:0;z-index:2;background:var(--bg);border-bottom:1px solid var(--line);padding:12px 16px;display:flex;gap:12px;align-items:center;flex-wrap:wrap}
h1{font-size:17px;margin:0;margin-right:auto}button{font:inherit;border:1px solid var(--line);background:var(--card);color:var(--ink);border-radius:8px;padding:6px 12px;cursor:pointer}
main{max-width:1200px;margin:0 auto;padding:16px}.case{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px;margin-bottom:18px}
.case h2{font-size:14px;margin:0 0 10px;color:var(--muted);font-weight:600}.pair{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.side h3{margin:0 0 6px;font-size:14px}.slides{display:grid;gap:8px}
.slide{background:var(--slide);border:1px solid var(--line);border-radius:10px;padding:10px}.slide .n{font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:var(--muted)}
.slide .h{font-weight:700;font-size:16px;margin:2px 0}.slide ul{margin:4px 0 0;padding-left:18px}.slide .cta{display:inline-block;margin-top:6px;border:1px solid var(--line);border-radius:999px;padding:2px 10px;font-weight:600}
.heads li{font-weight:600;font-size:16px;margin:6px 0}details{margin-top:6px;font-size:13px;color:var(--muted)}
table{width:100%;border-collapse:collapse;margin-top:10px}td{padding:4px 2px;border-top:1px solid var(--line)}td:first-child{color:var(--muted);width:40%}
.opts{display:flex;gap:6px;flex-wrap:wrap}.opts button{padding:3px 10px}.opts button.on{background:var(--pick);color:var(--bg);border-color:var(--pick)}
.reveal{display:none;margin-top:8px;font-size:13px;color:var(--muted)}body.revealed .reveal{display:block}.tagA{color:var(--a);font-weight:700}.tagB{color:var(--b);font-weight:700}
#score{display:none;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px;margin-bottom:18px}body.revealed #score{display:block}
@media (max-width:760px){.pair{grid-template-columns:1fr}}
</style></head><body>
<header><h1>Blinde tekstvergelijking</h1><span id="progress"></span><button id="reveal">Onthul A/B</button><button id="export">Exporteer stemmen</button></header>
<main><section id="score"></section><div id="cases"></div></main>
<script>
const DATA = ${json};
const CRITERIA = {
  carousel: [['hook','Dia 1 laat je swipen'],['flow','Elke dia verdient de volgende'],['concrete','Concreet & geloofwaardig'],['overall','Totaal']],
  headlines: [['hook','Stopt het scrollen'],['concrete','Concreet & geloofwaardig'],['overall','Totaal']],
};
const ALL = [['hook','Hook'],['flow','Verloop'],['concrete','Concreet & geloofwaardig'],['overall','Totaal']];
const CHOICES = [['L','Links'],['=','Gelijk'],['R','Rechts']];
let votes = {}; try { votes = JSON.parse(localStorage.getItem(DATA.key) || '{}'); } catch {}
const save = () => { try { localStorage.setItem(DATA.key, JSON.stringify(votes)); } catch {} render(); };
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const txt = (tag, text, className = '') => el(tag, { textContent: text ?? '', className });
function winner(c, pick) { if (pick === '=') return '='; return (pick === 'L') === (c.leftRun === 'A') ? 'A' : 'B'; }
function slide(n, head, ...rest) { return el('div', { className: 'slide' }, txt('div', n, 'n'), txt('div', head, 'h'), ...rest); }
function carousel(p) {
  return el('div', { className: 'slides' },
    slide('Dia 1 · probleem', p.problem.headline, el('ul', {}, ...p.problem.captions.map(t => txt('li', t)))),
    slide('Dia 2 · oplossing', p.solution.headline, el('ul', {}, ...p.solution.lines.map(t => txt('li', t))), txt('div', 'Close-up: ' + p.solution.detail, 'n')),
    slide('Dia 3 · conversie', p.conversion.title, el('ul', {}, ...p.conversion.benefits.map(b => txt('li', b.label + ' (' + b.icon + ')'))), txt('div', p.conversion.claim), txt('span', p.conversion.cta, 'cta')),
    el('details', {}, txt('summary', 'Persona & scènes'), txt('p', p.persona), txt('p', '1: ' + p.problem.scene), txt('p', '2: ' + p.solution.scene), txt('p', '3: ' + p.conversion.scene)));
}
function body(c, s) { return c.kind === 'carousel' ? carousel(s.output) : el('ol', { className: 'heads' }, ...s.output.map(h => txt('li', h))); }
function render() {
  const root = document.getElementById('cases'); root.replaceChildren();
  let done = 0;
  for (const c of DATA.cases) {
    const v = votes[c.id] || {}; if (v.overall) done++;
    const rows = CRITERIA[c.kind].map(([k, label]) => el('tr', {}, txt('td', label), el('td', {}, el('div', { className: 'opts' },
      ...CHOICES.map(([val, text]) => el('button', { className: v[k] === val ? 'on' : '', textContent: text, onclick: () => { votes[c.id] = { ...v, [k]: val }; save(); } }))))));
    const tag = (s, isA) => (isA ? 'A · ' + DATA.a.label : 'B · ' + DATA.b.label) + ' — ' + s.calls + ' call(s), ' + s.notes.length + ' review-opmerking(en)';
    const notes = (s) => s.notes.length ? el('ul', {}, ...s.notes.map(n => txt('li', n))) : txt('div', 'Geen review-opmerkingen.');
    root.append(el('article', { className: 'case' },
      txt('h2', c.title),
      el('div', { className: 'pair' },
        el('div', { className: 'side' }, txt('h3', 'Links'), body(c, c.left)),
        el('div', { className: 'side' }, txt('h3', 'Rechts'), body(c, c.right))),
      el('table', {}, ...rows),
      el('div', { className: 'reveal' },
        el('div', { className: 'pair' },
          el('div', {}, txt('b', 'Links = ' + tag(c.left, c.leftRun === 'A')), notes(c.left)),
          el('div', {}, txt('b', 'Rechts = ' + tag(c.right, c.leftRun !== 'A')), notes(c.right))))));
  }
  document.getElementById('progress').textContent = done + ' / ' + DATA.cases.length + ' beoordeeld';
  const score = document.getElementById('score');
  score.replaceChildren(txt('h2', 'Uitslag (A = ' + DATA.a.label + ' ' + DATA.a.writer + ', B = ' + DATA.b.label + ' ' + DATA.b.writer + ')'));
  for (const [k, label] of ALL) {
    const t = { A: 0, B: 0, '=': 0 };
    for (const c of DATA.cases) { const pick = (votes[c.id] || {})[k]; if (pick) t[winner(c, pick)]++; }
    score.append(el('div', { innerHTML: label + ': <span class="tagA">A ' + t.A + '</span> · gelijk ' + t['='] + ' · <span class="tagB">B ' + t.B + '</span>' }));
  }
  const notesOf = (run) => DATA.cases.reduce((sum, c) => sum + ((c.leftRun === run) ? c.left : c.right).notes.length, 0);
  score.append(txt('p', 'Review-opmerkingen over alle cases (lager is beter): A ' + notesOf('A') + ' · B ' + notesOf('B')));
  if (DATA.a.fake || DATA.b.fake) score.append(txt('p', 'Let op: minstens één run gebruikte nep-antwoorden (AI_FAKE_PROVIDERS).'));
}
document.getElementById('reveal').onclick = () => document.body.classList.toggle('revealed');
document.getElementById('export').onclick = () => {
  const rows = DATA.cases.map(c => ({ id: c.id, ...Object.fromEntries(CRITERIA[c.kind].map(([k]) => [k, (votes[c.id] || {})[k] ? winner(c, votes[c.id][k]) : null])) }));
  const blob = new Blob([JSON.stringify({ a: DATA.a, b: DATA.b, votes: rows }, null, 2)], { type: 'application/json' });
  el('a', { href: URL.createObjectURL(blob), download: 'copy-votes-' + DATA.a.label + '-vs-' + DATA.b.label + '.json' }).click();
};
render();
</script></body></html>
`;
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
