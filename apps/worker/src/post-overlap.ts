import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FakeTextAdapter, OpenAITextAdapter, TextModelRegistry, type ProviderId } from '@ellie/ai-providers';
import { aiEnv, baseEnv, databaseEnv, loadEnv, storageEnv } from '@ellie/config';
import { createPrismaClient } from '@ellie/db';
import { COVER_LIMIT, EditDocument, LARGE_COVER_LIMIT, type FocusBox, type TextCoverage, type TextLayer } from '@ellie/mod-editor/contracts';
import { coverageKind, covers, layerRect, measureEm, postLayers, textCoverage } from '@ellie/mod-editor/server';
import { postSlideContent } from '@ellie/mod-generation/server';
import { loadSeedModels } from '@ellie/mod-models/server';
import type { PostOverlay } from '@ellie/mod-prompt-engine/contracts';
import { FocusFinderV1, fakeTextModelAnswer } from '@ellie/mod-prompt-engine/server';
import { GcsStorage } from '@ellie/storage';

/**
 * `pnpm posts:overlap` — how often post-slide text lies on a face or the product, on slides that
 * were really made (phase 0 of docs/research/daily-image-quality-plan.md).
 *
 * For each recent image slide of a post (not chats): measures the focus on the ORIGINAL image
 * (the app's FocusFinder + first text model, cached per image in eval/runs/post-overlap-focus.json,
 * so a second run costs nothing), then compares the text as it was stored (the editor document)
 * with the text the CURRENT layout sets on the same image. Writes a JSON summary and an HTML sheet
 * with the boxes drawn (eval/runs/post-overlap-<label>.html).
 *
 *   --label=name     output name (default: today's date)
 *   --days=14        slides from the last N days
 *   --limit=80       at most this many slides (newest first)
 *   --purpose=daily  only Daily Drops (or content = Studio/bulk); default both
 *   --dry-run        list the slides and how many need a measurement; call nothing
 *
 * Costs: one text-model vision call per slide not measured before (gpt-6-luna: a fraction of a cent).
 * Nothing is changed in the database or storage.
 */
const ROOT = join(__dirname, '..', '..', '..');
const RUNS = join(ROOT, 'eval', 'runs');
const FOCUS_CACHE = join(RUNS, 'post-overlap-focus.json');
const CONCURRENCY = 4;

const args = process.argv.slice(2);
const arg = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);

interface Slide {
  itemId: string;
  assetId: string;
  purpose: string;
  layout: string;
  aspectRatio: string;
  imageUrl: string;
  focus: FocusBox[] | null;
  stored: { layers: TextLayer[]; coverage: TextCoverage | null };
  current: { layers: TextLayer[]; coverage: TextCoverage | null; dropped: number };
}

async function main() {
  const label = arg('label') ?? new Date().toISOString().slice(0, 10);
  if (!/^[a-z0-9._-]+$/i.test(label)) throw new Error('--label: letters, digits, . _ -');
  const days = Number(arg('days') ?? 14);
  const limit = Number(arg('limit') ?? 80);
  const purpose = arg('purpose');
  const dryRun = args.includes('--dry-run');
  const env = loadEnv(baseEnv.extend(databaseEnv.shape).extend(storageEnv.shape).extend(aiEnv.shape));
  const fake = env.AI_FAKE_PROVIDERS || !env.OPENAI_API_KEY;
  const db = createPrismaClient(env.DATABASE_URL, { poolSize: 4 });
  const storage = new GcsStorage({ bucket: env.GCS_BUCKET, projectId: env.GCS_PROJECT_ID, emulatorHost: env.GCS_EMULATOR_HOST });

  try {
    const items = await db.generationItem.findMany({
      where: {
        status: 'succeeded',
        mediaAssetId: { not: null },
        createdAt: { gte: new Date(Date.now() - days * 86_400_000) },
        job: { type: 'post', ...(purpose ? { purpose } : {}) },
      },
      select: { id: true, mediaAssetId: true, promptSpec: true, job: { select: { aspectRatio: true, purpose: true } } },
      orderBy: { createdAt: 'desc' },
      take: limit * 2,
    });
    const slides = items
      .map((item) => {
        const spec = item.promptSpec as { postOverlay?: unknown; rendered?: boolean } | null;
        const overlay = asOverlay(spec?.postOverlay);
        if (!overlay || spec?.rendered || overlay.layout === 'chat') return null;
        return { item, overlay };
      })
      .filter((s): s is NonNullable<typeof s> => s !== null)
      .slice(0, limit);
    const assetIds = slides.map((s) => s.item.mediaAssetId!);
    const [assets, edits] = await Promise.all([
      db.mediaAsset.findMany({ where: { id: { in: assetIds }, deletedAt: null }, select: { id: true, storageKey: true } }),
      db.mediaEdit.findMany({ where: { assetId: { in: assetIds } }, select: { assetId: true, document: true } }),
    ]);
    const keyOf = new Map(assets.map((a) => [a.id, a.storageKey]));
    const docOf = new Map(edits.map((e) => [e.assetId, e.document]));
    const live = slides.filter((s) => keyOf.has(s.item.mediaAssetId!));

    mkdirSync(RUNS, { recursive: true });
    const cache: Record<string, FocusBox[] | null> = existsSync(FOCUS_CACHE) ? JSON.parse(readFileSync(FOCUS_CACHE, 'utf8')) : {};
    const toMeasure = live.filter((s) => !(s.item.mediaAssetId! in cache));
    console.warn(`[posts:overlap] ${live.length} slides (of ${slides.length}; the rest were deleted), ${toMeasure.length} to measure${fake ? ' — FAKE focus' : ''}`);
    if (dryRun) {
      for (const s of live) console.warn(`  · ${s.item.job.purpose} ${s.overlay.layout} ${s.item.mediaAssetId}${s.item.mediaAssetId! in cache ? ' (measured)' : ''}`);
      return;
    }

    // Focus on the original (text-free) image, exactly as the worker measures it.
    const [model] = loadSeedModels().filter((m) => m.capabilities.includes('text') && m.enabled);
    if (!model) throw new Error('No enabled text model in modules/models/seed/models.json');
    const registry = fake
      ? new TextModelRegistry([], new FakeTextAdapter(fakeTextModelAnswer))
      : new TextModelRegistry([new OpenAITextAdapter({ apiKey: env.OPENAI_API_KEY!, project: env.OPENAI_PROJECT_ID })]);
    const adapter = registry.get(model.provider as ProviderId);
    const finder = new FocusFinderV1();
    const queue = [...toMeasure];
    const work = async () => {
      for (let s = queue.shift(); s; s = queue.shift()) {
        const assetId = s.item.mediaAssetId!;
        try {
          const data = await storage.getObject(keyOf.get(assetId)!);
          const answer = await adapter.generateJson(
            { providerModelId: model.providerModelId, ...finder.request(), images: [{ mimeType: 'image/png', data }] },
            { signal: AbortSignal.timeout(model.timeoutMs), meta: { modelKey: model.key, userId: null, kind: 'eval' } },
          );
          cache[assetId] = finder.parse(answer.json);
        } catch (error) {
          console.warn(`  ! ${assetId}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, work));
    writeFileSync(FOCUS_CACHE, `${JSON.stringify(cache, null, 2)}\n`);

    const results: Slide[] = [];
    for (const s of live) {
      const assetId = s.item.mediaAssetId!;
      const focus = cache[assetId] ?? null;
      const aspectRatio = s.item.job.aspectRatio;
      const ratio = ratioOf(aspectRatio);
      const doc = EditDocument.safeParse(docOf.get(assetId));
      const storedLayers = doc.success ? doc.data.layers : [];
      const current = postLayers(postSlideContent(s.overlay, focus ?? undefined), aspectRatio, null, measureEm);
      results.push({
        itemId: s.item.id,
        assetId,
        purpose: s.item.job.purpose,
        layout: s.overlay.layout,
        aspectRatio,
        imageUrl: (await storage.createDownloadUrl(keyOf.get(assetId)!, { expiresInSeconds: 7 * 86_400 })).url,
        focus,
        stored: { layers: storedLayers, coverage: focus?.length ? textCoverage(storedLayers, focus, ratio, measureEm) : null },
        current: { layers: current.layers, coverage: current.coverage, dropped: current.dropped },
      });
    }

    const summary = summarise(results);
    writeFileSync(join(RUNS, `post-overlap-${label}.json`), `${JSON.stringify({ label, createdAt: new Date().toISOString(), coverLimit: COVER_LIMIT, summary, slides: results }, null, 2)}\n`);
    writeFileSync(join(RUNS, `post-overlap-${label}.html`), sheet(label, summary, results));
    console.warn(`[posts:overlap] measured ${summary.measured} of ${summary.slides} slides`);
    console.warn(`  text on a face:           stored ${pct(summary.stored.head)}  →  current layout ${pct(summary.current.head)}`);
    console.warn(`  text on a product:        stored ${pct(summary.stored.product)}  →  current layout ${pct(summary.current.product)}`);
    console.warn(`  > ${LARGE_COVER_LIMIT * 100}% of a large product: stored ${pct(summary.stored.largeProduct)}  →  current layout ${pct(summary.current.largeProduct)}`);
    console.warn(`  any of these:             stored ${pct(summary.stored.any)}  →  current layout ${pct(summary.current.any)}`);
    console.warn(`  supporting texts left out by the current layout: ${summary.dropped}`);
    console.warn(`  sheet: eval/runs/post-overlap-${label}.html`);
  } finally {
    await db.$disconnect();
  }
}

/** The stored spec's post overlay (written by the engine; only its shape is checked here). */
function asOverlay(value: unknown): PostOverlay | null {
  const o = value as Partial<PostOverlay> | null | undefined;
  return o && typeof o.layout === 'string' && Array.isArray(o.texts) ? (o as PostOverlay) : null;
}

function summarise(slides: readonly Slide[]) {
  const measured = slides.filter((s) => s.focus?.length);
  // Per kind: slides where that kind was measured, and those where text covers more than allowed.
  const share = (pick: (s: Slide) => TextCoverage | null, kind: keyof TextCoverage) => {
    const relevant = measured.filter((s) => s.focus!.some((f) => coverageKind(f) === kind));
    const limit = kind === 'largeProduct' ? LARGE_COVER_LIMIT : COVER_LIMIT;
    return { covered: relevant.filter((s) => (pick(s)?.[kind] ?? 0) > limit).length, of: relevant.length };
  };
  const side = (pick: (s: Slide) => TextCoverage | null) => ({
    head: share(pick, 'head'),
    product: share(pick, 'product'),
    largeProduct: share(pick, 'largeProduct'),
    any: { covered: measured.filter((s) => { const c = pick(s); return c ? covers(c) : false; }).length, of: measured.length },
  });
  return {
    slides: slides.length,
    measured: measured.length,
    stored: side((s) => s.stored.coverage),
    current: side((s) => s.current.coverage),
    dropped: slides.reduce((sum, s) => sum + s.current.dropped, 0),
  };
}

const pct = (x: { covered: number; of: number }) => (x.of ? `${Math.round((100 * x.covered) / x.of)}% (${x.covered}/${x.of})` : '–');

function ratioOf(aspectRatio: string): number {
  const [w, h] = aspectRatio.split(':').map(Number);
  return w && h ? w / h : 3 / 4;
}

const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** One card per slide: the stored text (left) and the current layout (right), boxes drawn over the image. */
function sheet(label: string, summary: ReturnType<typeof summarise>, slides: readonly Slide[]): string {
  const W = 220;
  const panel = (s: Slide, layers: readonly TextLayer[], coverage: TextCoverage | null, title: string) => {
    const ratio = ratioOf(s.aspectRatio);
    const H = Math.round(W / ratio);
    const box = (r: { x: number; y: number; w: number; h: number }, style: string, text = '') =>
      `<div style="position:absolute;left:${r.x * W}px;top:${r.y * H}px;width:${r.w * W}px;height:${r.h * H}px;${style}">${text}</div>`;
    const colour = { head: '#ef4444', product: '#3b82f6', largeProduct: '#93c5fd' } as const;
    const focus = (s.focus ?? []).map((f) => { const k = coverageKind(f); return box(f, `border:2px ${k === 'largeProduct' ? 'dashed' : 'solid'} ${k ? colour[k] : '#a3a3a3'}`); });
    const texts = layers.map((l) => box(layerRect(l, ratio, measureEm), 'background:rgba(250,204,21,.45);outline:1px solid #ca8a04;font:9px/1.1 sans-serif;color:#111;overflow:hidden', esc(l.text)));
    const bad = coverage ? covers(coverage) : false;
    const note = coverage ? `face ${Math.round(coverage.head * 100)}% · product ${Math.round(Math.max(coverage.product, coverage.largeProduct) * 100)}%` : 'not measured';
    return `<div><div style="font:11px sans-serif;margin:2px 0;color:${bad ? '#b91c1c' : '#166534'}">${title}: ${note}</div><div style="position:relative;width:${W}px;height:${H}px;background:#eee url('${s.imageUrl}') center/cover">${focus.join('')}${texts.join('')}</div></div>`;
  };
  const cards = slides.map(
    (s) => `<div style="border:1px solid #ddd;padding:6px;border-radius:6px"><div style="font:600 12px sans-serif">${esc(s.purpose)} · ${esc(s.layout)} · ${esc(s.aspectRatio)}${s.current.dropped ? ` · ${s.current.dropped} left out` : ''}</div><div style="display:flex;gap:6px">${panel(s, s.stored.layers, s.stored.coverage, 'stored')}${panel(s, s.current.layers, s.current.coverage, 'current')}</div></div>`,
  );
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Post text overlap · ${esc(label)}</title></head><body style="margin:16px;font-family:sans-serif">
<h1 style="font-size:18px">Post text on faces and products · ${esc(label)}</h1>
<p style="font-size:13px">Measured ${summary.measured} of ${summary.slides} slides. Text on a face: stored ${pct(summary.stored.head)} → current ${pct(summary.current.head)}. On a product: stored ${pct(summary.stored.product)} → current ${pct(summary.current.product)}. On more than ${LARGE_COVER_LIMIT * 100}% of a large product (worn, filling the frame): stored ${pct(summary.stored.largeProduct)} → current ${pct(summary.current.largeProduct)}. Any: stored ${pct(summary.stored.any)} → current ${pct(summary.current.any)}. Covered = more than ${COVER_LIMIT * 100}% of a face or product box. Red = face, blue = product (dashed = large), yellow = text.</p>
<div style="display:flex;flex-wrap:wrap;gap:10px">${cards.join('')}</div></body></html>
`;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
