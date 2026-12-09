import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { FakeTextAdapter, OpenAITextAdapter, TextModelRegistry, type BinaryImage, type ProviderId } from '@ellie/ai-providers';
import { aiEnv, baseEnv, loadEnv } from '@ellie/config';
import { draftWithReview } from '@ellie/mod-generation/server';
import { loadSeedModels } from '@ellie/mod-models/server';
import { CarouselLanguage, type CarouselPlanInput, type CarouselPlanner, type HeadlineWriter } from '@ellie/mod-prompt-engine/contracts';
import { CarouselPlannerV1, CarouselPlannerV2, HeadlineWriterV1, HeadlineWriterV2, fakeTextModelAnswer } from '@ellie/mod-prompt-engine/server';
import { z } from 'zod';

/**
 * `pnpm copy:eval --label=<name>` — runs the fixed COPY set (eval/copy-set.json: products ×
 * languages × carousel plan / headline suggestions) through the real writers and text model, with
 * the same review + one-rewrite flow as the app. Compare two runs blind with `pnpm copy:compare`.
 *
 *   --label=name          output eval/runs/copy-<name>.json (required)
 *   --writer=v1|v2        planner + headline writer version (default: v2, what the app uses)
 *   --only=matcha,nl,…    limit per dimension: product ids, languages, kinds (carousel, headlines)
 *   --force               run cases again that already have a result (default: resume)
 *   --dry-run             print the cases and the first request of one case; call nothing
 *
 * Text only: no database, no credits, no images generated. A case makes at most 2 text-model calls.
 * With AI_FAKE_PROVIDERS=true (or no OPENAI_API_KEY) it answers with fixed samples (script check only).
 */
const ROOT = join(__dirname, '..', '..', '..');
const EVAL_DIR = join(ROOT, 'eval');
const CONCURRENCY = 3;
const MIME: Record<string, string> = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };

const Kind = z.enum(['carousel', 'headlines']);
type Kind = z.infer<typeof Kind>;

const CopySet = z.object({
  languages: z.array(CarouselLanguage).min(1),
  kinds: z.array(Kind).min(1),
  products: z
    .array(
      z.object({
        id: z.string().regex(/^[a-z0-9-]+$/),
        brand: z.string(),
        name: z.string(),
        description: z.string().nullable(),
        direction: z.string().optional(),
      }),
    )
    .min(1),
});
type CopyProduct = z.infer<typeof CopySet>['products'][number];

interface CopyCase {
  id: string;
  product: string;
  language: CarouselLanguage;
  kind: Kind;
  /** The plan (carousel) or the headline list; null when the case failed. */
  output: unknown;
  /** Text-model calls made (1 = first draft kept, 2 = quiet retry or rewrite). */
  calls: number;
  /** Review notes on the first draft (what the rewrite was asked to fix). */
  firstNotes: string[];
  /** Review notes on the result, by the CURRENT checks (also for v1 runs, so runs are comparable). */
  finalNotes: string[];
  error?: string;
}

interface CopyRun {
  label: string;
  updatedAt: string;
  writer: 'v1' | 'v2';
  versions: { planner: string; headlines: string };
  model: string;
  fake: boolean;
  cases: Record<string, CopyCase>;
}

const args = process.argv.slice(2);
const arg = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const list = (name: string) => arg(name)?.split(',').map((s) => s.trim()).filter(Boolean) ?? null;

/** The cover photo from eval/products/<id>/ (first by file name), like the app sends it. */
function coverPhoto(productId: string): BinaryImage[] {
  const dir = join(EVAL_DIR, 'products', productId);
  if (!existsSync(dir)) return [];
  const file = readdirSync(dir).sort().find((f) => MIME[extname(f).toLowerCase()]);
  return file ? [{ mimeType: MIME[extname(file).toLowerCase()]!, data: readFileSync(join(dir, file)) }] : [];
}

async function main() {
  const label = arg('label');
  if (!label || !/^[a-z0-9._-]+$/i.test(label)) throw new Error('Give a run name: --label=baseline (letters, digits, . _ -)');
  const writer = (arg('writer') ?? 'v2') as CopyRun['writer'];
  if (writer !== 'v1' && writer !== 'v2') throw new Error('--writer must be v1 or v2');
  const dryRun = args.includes('--dry-run');
  const force = args.includes('--force');
  const env = loadEnv(baseEnv.extend(aiEnv.shape));
  const fake = env.AI_FAKE_PROVIDERS || !env.OPENAI_API_KEY;

  const planner: CarouselPlanner = writer === 'v1' ? new CarouselPlannerV1() : new CarouselPlannerV2();
  const headlines: HeadlineWriter = writer === 'v1' ? new HeadlineWriterV1() : new HeadlineWriterV2();
  // The review is always the current one: it scores v1 and v2 results alike (v1 itself never rewrites).
  const scorer = { carousel: new CarouselPlannerV2(), headlines: new HeadlineWriterV2() };
  const set = CopySet.parse(JSON.parse(readFileSync(join(EVAL_DIR, 'copy-set.json'), 'utf8')));
  const [model] = loadSeedModels().filter((m) => m.capabilities.includes('text') && m.enabled);
  if (!model) throw new Error('No enabled text model in modules/models/seed/models.json');

  mkdirSync(join(EVAL_DIR, 'runs'), { recursive: true });
  const runPath = join(EVAL_DIR, 'runs', `copy-${label}.json`);
  const previous: CopyRun | null = existsSync(runPath) ? (JSON.parse(readFileSync(runPath, 'utf8')) as CopyRun) : null;
  if (previous && previous.writer !== writer) throw new Error(`Run '${label}' was made with --writer=${previous.writer}. Use another --label.`);
  const run: CopyRun = {
    label,
    updatedAt: new Date().toISOString(),
    writer,
    versions: { planner: planner.version, headlines: headlines.version },
    model: model.key,
    fake,
    cases: previous?.cases ?? {},
  };

  // --only filters per dimension: "matcha,nl" = the matcha product in Dutch (both kinds).
  const only = list('only') ?? [];
  const keep = (value: string, all: readonly string[]) => !only.some((o) => all.includes(o)) || only.includes(value);
  const unknown = only.filter((o) => ![...set.products.map((p) => p.id), ...set.languages, ...set.kinds].includes(o));
  if (unknown.length) throw new Error(`--only: unknown ${unknown.join(', ')} (use product ids, languages or kinds from eval/copy-set.json)`);
  const cases: { id: string; product: CopyProduct; language: CarouselLanguage; kind: Kind }[] = [];
  for (const product of set.products) {
    for (const language of set.languages) {
      for (const kind of set.kinds) {
        if (!keep(product.id, set.products.map((p) => p.id)) || !keep(language, set.languages) || !keep(kind, set.kinds)) continue;
        cases.push({ id: `${product.id}__${language}__${kind}`, product, language, kind });
      }
    }
  }
  const todo = cases.filter((c) => force || !run.cases[c.id]?.output);
  console.warn(`[copy-eval] ${label} (${writer}: ${run.versions.planner}, ${run.versions.headlines}; ${model.key}): ${todo.length} of ${cases.length} cases, at most ${todo.length * 2} text-model calls${fake ? ' — FAKE answers' : ''}`);

  const planInput = (c: (typeof cases)[number]): CarouselPlanInput => ({
    product: { name: c.product.name, brand: c.product.brand, description: c.product.description, brandStyle: null },
    language: c.language,
    direction: c.product.direction,
    avatar: null,
    offer: null,
  });
  if (dryRun) {
    for (const c of todo) console.warn(`  · ${c.id}`);
    const sample = todo[0];
    if (sample) {
      const request = sample.kind === 'carousel' ? planner.request(planInput(sample)) : headlines.request(planInput(sample));
      console.warn(`\n— first request (${sample.id})\nSYSTEM:\n${request.system}\n\nPROMPT:\n${request.prompt}`);
    }
    return;
  }

  const registry = fake
    ? new TextModelRegistry([], new FakeTextAdapter(fakeTextModelAnswer))
    : new TextModelRegistry([new OpenAITextAdapter({ apiKey: env.OPENAI_API_KEY!, project: env.OPENAI_PROJECT_ID })]);
  const adapter = registry.get(model.provider as ProviderId);
  const save = () => writeFileSync(runPath, `${JSON.stringify({ ...run, updatedAt: new Date().toISOString() }, null, 2)}\n`);

  const queue = [...todo];
  let failed = 0;
  const worker = async () => {
    for (let c = queue.shift(); c; c = queue.shift()) {
      const input = planInput(c);
      const images = c.kind === 'carousel' ? coverPhoto(c.product.id) : [];
      let calls = 0;
      let firstNotes: string[] = [];
      const ask = async (feedback: readonly string[]) => {
        calls += 1;
        if (feedback.length) firstNotes = [...feedback];
        const request = c.kind === 'carousel' ? planner.request(input, feedback) : headlines.request(input, feedback);
        return (await adapter.generateJson({ providerModelId: model.providerModelId, ...request, images }, { signal: AbortSignal.timeout(model.timeoutMs), meta: { modelKey: model.key, userId: null, kind: 'eval' } })).json;
      };
      try {
        let output: unknown;
        let finalNotes: string[];
        if (c.kind === 'carousel') {
          const plan = await draftWithReview({ ask, parse: (json) => planner.parse(json, c.language), review: (p) => planner.review(p, input), unavailable: 'planning failed' });
          output = plan;
          finalNotes = scorer.carousel.review(plan, input);
        } else {
          const suggestions = await draftWithReview({ ask, parse: (json) => headlines.parse(json), review: (h) => headlines.review(h, input), unavailable: 'headlines failed' });
          output = suggestions;
          finalNotes = scorer.headlines.review(suggestions, input);
        }
        run.cases[c.id] = { id: c.id, product: c.product.id, language: c.language, kind: c.kind, output, calls, firstNotes, finalNotes };
        console.warn(`  ✓ ${c.id} (${calls} call${calls > 1 ? 's' : ''}, ${finalNotes.length} note${finalNotes.length === 1 ? '' : 's'})`);
      } catch (error) {
        failed += 1;
        const message = error instanceof Error ? error.message : String(error);
        run.cases[c.id] = { id: c.id, product: c.product.id, language: c.language, kind: c.kind, output: null, calls, firstNotes, finalNotes: [], error: message };
        console.warn(`  ✗ ${c.id}: ${message}`);
      }
      save();
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  save();
  const done = Object.values(run.cases).filter((c) => c.output);
  const notes = done.reduce((sum, c) => sum + c.finalNotes.length, 0);
  console.warn(`[copy-eval] done: ${todo.length - failed} saved in eval/runs/copy-${label}.json${failed ? `, ${failed} failed (run again to retry)` : ''}. Review notes left: ${notes} over ${done.length} cases.`);
  if (failed) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
