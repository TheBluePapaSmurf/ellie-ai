import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * `pnpm quality:compare --a=baseline --b=candidate` — writes eval/runs/compare-<a>-vs-<b>.html: a
 * BLIND side-by-side sheet of two `quality:eval` runs. Per case the sides are shuffled (fixed per
 * case), you pick the better image per criterion, and "Reveal" shows which run won. Votes stay in
 * the browser (localStorage) and can be exported as JSON. Open the file straight from disk.
 */
const RUNS = join(__dirname, '..', '..', '..', 'eval', 'runs');

interface RunCase {
  id: string;
  product: string;
  scenario: string;
  model: string;
  file: string | null;
  positive: string;
  presetVersions: Record<string, number>;
}
interface Manifest {
  label: string;
  engineVersion: string;
  pins: Record<string, number>;
  fake: boolean;
  cases: Record<string, RunCase>;
}

const arg = (name: string) => process.argv.slice(2).find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);

function load(label: string): Manifest {
  const path = join(RUNS, label, 'manifest.json');
  if (!existsSync(path)) throw new Error(`No run '${label}' (expected ${path}). Run pnpm quality:eval --label=${label} first.`);
  return JSON.parse(readFileSync(path, 'utf8')) as Manifest;
}

/** Only the preset versions that differ between the two prompts, e.g. "styles/ugc 1→2". */
function versionDiff(a: RunCase, b: RunCase): string[] {
  const keys = new Set([...Object.keys(a.presetVersions), ...Object.keys(b.presetVersions)]);
  return [...keys].filter((k) => a.presetVersions[k] !== b.presetVersions[k]).map((k) => `${k} ${a.presetVersions[k] ?? '–'}→${b.presetVersions[k] ?? '–'}`);
}

function main() {
  const [la, lb] = [arg('a'), arg('b')];
  if (!la || !lb) throw new Error('Usage: pnpm quality:compare --a=baseline --b=candidate');
  const [a, b] = [load(la), load(lb)];
  const cases = Object.values(a.cases)
    .filter((c) => c.file && b.cases[c.id]?.file)
    .sort((x, y) => x.id.localeCompare(y.id))
    .map((c) => {
      const other = b.cases[c.id]!;
      // Fixed per case and pair, so reopening the sheet shows the same sides.
      const aLeft = createHash('sha256').update(`${la}|${lb}|${c.id}`).digest()[0]! % 2 === 0;
      return {
        id: c.id,
        title: `${c.product} · ${c.scenario} · ${c.model}`,
        left: aLeft ? `${la}/${c.file}` : `${lb}/${other.file}`,
        right: aLeft ? `${lb}/${other.file}` : `${la}/${c.file}`,
        leftRun: aLeft ? 'A' : 'B',
        changes: versionDiff(c, other),
        promptA: c.positive,
        promptB: other.positive,
      };
    });
  if (cases.length === 0) throw new Error('The two runs have no finished cases in common.');
  const missing = Object.keys(a.cases).length + Object.keys(b.cases).length - 2 * cases.length;

  const data = {
    key: `ellie-eval:${la}:${lb}`,
    a: { label: la, engine: a.engineVersion, pins: a.pins, fake: a.fake },
    b: { label: lb, engine: b.engineVersion, pins: b.pins, fake: b.fake },
    cases,
  };
  const out = join(RUNS, `compare-${la}-vs-${lb}.html`);
  writeFileSync(out, html(data));
  console.warn(`[compare] ${cases.length} cases${missing > 0 ? ` (${missing} not in both runs, skipped)` : ''} → ${out}`);
}

function html(data: unknown): string {
  // JSON inside <script>: escape "<" so prompt text can never close the tag.
  const json = JSON.stringify(data).replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Ellie kwaliteitsvergelijking</title>
<style>
:root{--bg:#f6f5f2;--card:#fff;--ink:#1d1b18;--muted:#6b665e;--line:#e4e0d8;--a:#2f6fdf;--b:#d9472b;--pick:#1d1b18}
@media (prefers-color-scheme:dark){:root{--bg:#141311;--card:#1e1c19;--ink:#f1eee8;--muted:#a39d92;--line:#34312c;--pick:#f1eee8}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.45 system-ui,sans-serif}
header{position:sticky;top:0;z-index:2;background:var(--bg);border-bottom:1px solid var(--line);padding:12px 16px;display:flex;gap:12px;align-items:center;flex-wrap:wrap}
h1{font-size:17px;margin:0;margin-right:auto}button{font:inherit;border:1px solid var(--line);background:var(--card);color:var(--ink);border-radius:8px;padding:6px 12px;cursor:pointer}
main{max-width:1100px;margin:0 auto;padding:16px}.case{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px;margin-bottom:18px}
.case h2{font-size:14px;margin:0 0 10px;color:var(--muted);font-weight:600}.pair{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.pair figure{margin:0}.pair img{width:100%;border-radius:8px;display:block;background:var(--line)}.pair figcaption{font-weight:700;margin-top:4px}
table{width:100%;border-collapse:collapse;margin-top:10px}td{padding:4px 2px;border-top:1px solid var(--line)}td:first-child{color:var(--muted);width:40%}
.opts{display:flex;gap:6px;flex-wrap:wrap}.opts button{padding:3px 10px}.opts button.on{background:var(--pick);color:var(--bg);border-color:var(--pick)}
.reveal{display:none;margin-top:8px;font-size:13px;color:var(--muted)}body.revealed .reveal{display:block}.tagA{color:var(--a);font-weight:700}.tagB{color:var(--b);font-weight:700}
#score{display:none;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px;margin-bottom:18px}body.revealed #score{display:block}
details pre{white-space:pre-wrap;font-size:12px;background:var(--bg);padding:8px;border-radius:6px}
@media (max-width:640px){.pair{gap:6px}td:first-child{width:auto}}
</style></head><body>
<header><h1>Blinde vergelijking</h1><span id="progress"></span><button id="reveal">Onthul A/B</button><button id="export">Exporteer stemmen</button></header>
<main><section id="score"></section><div id="cases"></div></main>
<script>
const DATA = ${json};
const CRITERIA = [['product','Product klopt'],['real','Echt / TikTok-gevoel'],['anatomy','Handen & anatomie'],['overall','Totaal']];
const CHOICES = [['L','Links'],['=','Gelijk'],['R','Rechts']];
let votes = {}; try { votes = JSON.parse(localStorage.getItem(DATA.key) || '{}'); } catch {}
const save = () => { try { localStorage.setItem(DATA.key, JSON.stringify(votes)); } catch {} render(); };
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
function winner(c, pick) { if (pick === '=') return '='; const leftIsA = c.leftRun === 'A'; return (pick === 'L') === leftIsA ? 'A' : 'B'; }
function render() {
  const root = document.getElementById('cases'); root.replaceChildren();
  let done = 0;
  for (const c of DATA.cases) {
    const v = votes[c.id] || {}; if (v.overall) done++;
    const rows = CRITERIA.map(([k, label]) => el('tr', {}, el('td', {}, label), el('td', {}, el('div', { className: 'opts' },
      ...CHOICES.map(([val, text]) => el('button', { className: v[k] === val ? 'on' : '', textContent: text, onclick: () => { votes[c.id] = { ...v, [k]: val }; save(); } }))))));
    const leftTag = c.leftRun === 'A' ? 'A · ' + DATA.a.label : 'B · ' + DATA.b.label;
    const rightTag = c.leftRun === 'A' ? 'B · ' + DATA.b.label : 'A · ' + DATA.a.label;
    root.append(el('article', { className: 'case' },
      el('h2', { textContent: c.title }),
      el('div', { className: 'pair' },
        el('figure', {}, el('img', { src: c.left, loading: 'lazy', alt: 'Links' }), el('figcaption', { textContent: 'Links' })),
        el('figure', {}, el('img', { src: c.right, loading: 'lazy', alt: 'Rechts' }), el('figcaption', { textContent: 'Rechts' }))),
      el('table', {}, ...rows),
      el('div', { className: 'reveal' },
        el('div', { innerHTML: 'Links = <b>' + leftTag + '</b> · Rechts = <b>' + rightTag + '</b>' }),
        el('div', { textContent: c.changes.length ? 'Verschil: ' + c.changes.join(', ') : 'Zelfde presetversies (engine- of modelverschil)' }),
        el('details', {}, el('summary', { textContent: 'Prompts' }), el('pre', { textContent: 'A: ' + c.promptA + '\\n\\nB: ' + c.promptB })))));
  }
  document.getElementById('progress').textContent = done + ' / ' + DATA.cases.length + ' beoordeeld';
  const score = document.getElementById('score'); score.replaceChildren(el('h2', { textContent: 'Uitslag (A = ' + DATA.a.label + ', B = ' + DATA.b.label + ')' }));
  for (const [k, label] of CRITERIA) {
    const t = { A: 0, B: 0, '=': 0 };
    for (const c of DATA.cases) { const pick = (votes[c.id] || {})[k]; if (pick) t[winner(c, pick)]++; }
    score.append(el('div', { innerHTML: label + ': <span class="tagA">A ' + t.A + '</span> · gelijk ' + t['='] + ' · <span class="tagB">B ' + t.B + '</span>' }));
  }
  if (DATA.a.fake || DATA.b.fake) score.append(el('p', { textContent: 'Let op: minstens één run gebruikte nep-afbeeldingen (AI_FAKE_PROVIDERS).' }));
}
document.getElementById('reveal').onclick = () => document.body.classList.toggle('revealed');
document.getElementById('export').onclick = () => {
  const rows = DATA.cases.map(c => ({ id: c.id, ...Object.fromEntries(CRITERIA.map(([k]) => [k, (votes[c.id] || {})[k] ? winner(c, votes[c.id][k]) : null])) }));
  const blob = new Blob([JSON.stringify({ a: DATA.a, b: DATA.b, votes: rows }, null, 2)], { type: 'application/json' });
  const link = el('a', { href: URL.createObjectURL(blob), download: 'votes-' + DATA.a.label + '-vs-' + DATA.b.label + '.json' }); link.click();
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
