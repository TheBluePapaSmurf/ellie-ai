import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { FakeTextAdapter, OpenAITextAdapter, TextModelRegistry, createProviderRegistry, type BinaryImage, type ProviderId } from '@ellie/ai-providers';
import { createThumbnail } from '@ellie/imaging';
import { aiEnv, baseEnv, loadEnv } from '@ellie/config';
import { estimatedImageCostUsd, providerParams, type ModelSpec } from '@ellie/mod-models/contracts';
import { loadSeedModels } from '@ellie/mod-models/server';
import { ENGINE_VERSION, PRODUCT_LOOK_PHOTOS, type PromptInput } from '@ellie/mod-prompt-engine/contracts';
import { ProductLookWriterV1, PromptEngine, fakeTextModelAnswer } from '@ellie/mod-prompt-engine/server';
import type { PromptPreset } from '@ellie/mod-prompt-library/contracts';
import { loadSeedPresets } from '@ellie/mod-prompt-library/server';
import { findTemplate } from '@ellie/mod-templates/contracts';
import { z } from 'zod';

/**
 * `pnpm quality:eval --label=<name>` — runs the fixed evaluation set (eval/quality-set.json) through
 * the REAL Prompt Engine and image models, so two runs can be compared blind (`pnpm quality:compare`).
 *
 *   --label=name           output folder eval/runs/<name> (required)
 *   --pin=styles/ugc@1,…   use an older preset version (A/B a preset change without git juggling)
 *   --models=key,…         limit to these Model Registry keys (default: the set's models)
 *   --only=serum,person    limit to product and/or scenario ids
 *   --force                regenerate images that already exist (default: resume, skip existing)
 *   --set=file.json        another evaluation set (path from eval/, e.g. runs/look-set.json)
 *   --looks                product looks: a text model describes each product from its photos once
 *                          (cached in the run folder), and the engine sends that text + only the cover
 *   --dry-run              print cases, prompts and the estimated cost; call nothing
 *
 * Seed data only (presets, models): no database, no credits, nothing stored outside eval/runs.
 * With AI_FAKE_PROVIDERS=true it runs offline with placeholder images (pipeline check only).
 */
const ROOT = join(__dirname, '..', '..', '..');
const EVAL_DIR = join(ROOT, 'eval');
const CONCURRENCY = 3;
const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const MIME: Record<string, string> = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };
const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

const EvalSet = z.object({
  aspectRatio: z.string(),
  models: z.array(z.string()).min(1),
  products: z
    .array(z.object({ id: z.string().regex(/^[a-z0-9-]+$/), brand: z.string(), name: z.string(), description: z.string().nullable() }))
    .min(1),
  scenarios: z
    .array(
      z.object({
        id: z.string().regex(/^[a-z0-9-]+$/),
        template: z.string(),
        overrides: z.record(z.string(), z.string()).optional(),
        brief: z.string().optional(),
      }),
    )
    .min(1),
});

interface CaseResult {
  id: string;
  product: string;
  scenario: string;
  model: string;
  file: string | null;
  error?: string;
  positive: string;
  negative: string;
  scene: Record<string, string | undefined>;
  presetVersions: Record<string, number>;
  references: number;
  /** Provider-reported tokens for the image (when the provider reports them). */
  inputTokens?: number;
  outputTokens?: number;
}

interface Manifest {
  label: string;
  updatedAt: string;
  engineVersion: string;
  pins: Record<string, number>;
  fake: boolean;
  /** Product looks used (--looks), per product id. */
  looks?: Record<string, string>;
  cases: Record<string, CaseResult>;
}

const args = process.argv.slice(2);
const arg = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const list = (name: string) => arg(name)?.split(',').map((s) => s.trim()).filter(Boolean) ?? null;

/** `category/key@version` pins → map; a pin must name an existing version. */
function parsePins(all: readonly PromptPreset[]): Map<string, number> {
  const pins = new Map<string, number>();
  for (const pin of list('pin') ?? []) {
    const match = /^([a-z-]+\/[a-z0-9-]+)@(\d+)$/.exec(pin);
    if (!match) throw new Error(`--pin '${pin}': use category/key@version, e.g. styles/ugc@1`);
    const [, id, version] = match as unknown as [string, string, string];
    if (!all.some((p) => `${p.category}/${p.key}` === id && p.version === Number(version))) {
      throw new Error(`--pin '${pin}': that preset version does not exist in the seed data`);
    }
    pins.set(id, Number(version));
  }
  return pins;
}

/** Same rule as the prompt library: the newest (allowed) version of every key decides. */
function presetsAsOf(all: readonly PromptPreset[], pins: Map<string, number>): PromptPreset[] {
  const allowed = all.filter((p) => p.version <= (pins.get(`${p.category}/${p.key}`) ?? Infinity));
  return allowed.filter((p) => !allowed.some((o) => o.category === p.category && o.key === p.key && o.version > p.version)).filter((p) => p.enabled);
}

function productPhotos(productId: string): Map<string, BinaryImage> {
  const dir = join(EVAL_DIR, 'products', productId);
  const photos = new Map<string, BinaryImage>();
  if (!existsSync(dir)) return photos;
  for (const file of readdirSync(dir).sort()) {
    const ext = extname(file).toLowerCase();
    if (IMAGE_EXT.has(ext)) photos.set(file, { mimeType: MIME[ext]!, data: readFileSync(join(dir, file)) });
  }
  return photos;
}

async function main() {
  const label = arg('label');
  if (!label || !/^[a-z0-9._-]+$/i.test(label)) throw new Error('Give a run name: --label=baseline (letters, digits, . _ -)');
  const dryRun = args.includes('--dry-run');
  const force = args.includes('--force');
  const env = loadEnv(baseEnv.extend(aiEnv.shape));

  const set = EvalSet.parse(JSON.parse(readFileSync(join(EVAL_DIR, arg('set') ?? 'quality-set.json'), 'utf8')));
  const useLooks = args.includes('--looks');
  const allPresets = loadSeedPresets();
  const pins = parsePins(allPresets);
  const presets = presetsAsOf(allPresets, pins);
  const models = loadSeedModels();
  const modelKeys = list('models') ?? set.models;
  const only = list('only');
  const engine = new PromptEngine();

  const runDir = join(EVAL_DIR, 'runs', label);
  const manifestPath = join(runDir, 'manifest.json');
  const previous: Manifest | null = existsSync(manifestPath) ? (JSON.parse(readFileSync(manifestPath, 'utf8')) as Manifest) : null;
  if (previous && JSON.stringify(previous.pins) !== JSON.stringify(Object.fromEntries(pins))) {
    throw new Error(`Run '${label}' was made with other pins (${JSON.stringify(previous.pins)}). Use another --label.`);
  }
  if (previous && Boolean(previous.looks) !== useLooks) throw new Error(`Run '${label}' was made ${useLooks ? 'without' : 'with'} --looks. Use another --label.`);
  const looks = useLooks ? await productLooks(set.products, previous?.looks ?? {}, env, dryRun) : null;
  const manifest: Manifest = {
    label,
    updatedAt: new Date().toISOString(),
    engineVersion: ENGINE_VERSION,
    pins: Object.fromEntries(pins),
    fake: env.AI_FAKE_PROVIDERS,
    ...(looks ? { looks } : {}),
    cases: previous?.cases ?? {},
  };

  // Build every case up front: prompt errors surface before anything is paid for.
  const cases: { result: CaseResult; model: ModelSpec; photos: Map<string, BinaryImage>; input: PromptInput }[] = [];
  for (const modelKey of modelKeys) {
    const model = models.find((m) => m.key === modelKey);
    if (!model) throw new Error(`Unknown model '${modelKey}' (see modules/models/seed/models.json)`);
    if (!model.aspectRatios.includes(set.aspectRatio as never)) throw new Error(`${modelKey} does not support ${set.aspectRatio}`);
    for (const product of set.products) {
      for (const scenario of set.scenarios) {
        if (only && !only.includes(product.id) && !only.includes(scenario.id)) continue;
        const template = findTemplate(scenario.template);
        if (!template) throw new Error(`Scenario '${scenario.id}': unknown template '${scenario.template}'`);
        const photos = productPhotos(product.id);
        const input: PromptInput = {
          template,
          model,
          product: { ...product, priceCents: null, brandStyle: null, look: looks?.[product.id] ?? null, referenceImageIds: [...photos.keys()] },
          avatar: null,
          aspectRatio: set.aspectRatio,
          quality: model.qualityOptions[0]!.key,
          platform: 'tiktok',
          text: { mode: 'none' },
          ...(scenario.brief ? { brief: scenario.brief } : {}),
          // Unknown categories/keys fail in engine.build below, before anything is paid for.
          ...(scenario.overrides ? { overrides: scenario.overrides as PromptInput['overrides'] } : {}),
        };
        const spec = engine.build(input, presets);
        const id = `${product.id}__${scenario.id}__${model.key}`;
        cases.push({
          model,
          photos,
          input,
          result: {
            id,
            product: product.id,
            scenario: scenario.id,
            model: model.key,
            file: manifest.cases[id]?.file ?? null,
            positive: spec.positive,
            negative: spec.negative,
            scene: spec.scene,
            presetVersions: spec.presetVersions,
            references: spec.references.length,
          },
        });
      }
    }
  }

  const todo = cases.filter((c) => force || !c.result.file || !existsSync(join(runDir, c.result.file)));
  const cost = todo.reduce((sum, c) => sum + (estimatedImageCostUsd(c.model) ?? 0.08), 0);
  console.warn(`[eval] ${label}: ${todo.length} of ${cases.length} cases to generate (≈ $${cost.toFixed(2)})${pins.size ? `, pins ${[...pins].map(([k, v]) => `${k}@${v}`).join(', ')}` : ''}`);
  if (dryRun) {
    for (const c of todo) console.warn(`\n— ${c.result.id} (${c.result.references} refs)\n${c.result.positive}\nNEGATIVE: ${c.result.negative}`);
    return;
  }
  if (env.AI_FAKE_PROVIDERS) console.warn('[eval] AI_FAKE_PROVIDERS=true: placeholder images, only useful to test the pipeline.');

  mkdirSync(runDir, { recursive: true });
  const registry = createProviderRegistry({
    openaiApiKey: env.OPENAI_API_KEY,
    openaiProject: env.OPENAI_PROJECT_ID,
    fake: env.AI_FAKE_PROVIDERS,
  });
  const save = () => writeFileSync(manifestPath, `${JSON.stringify({ ...manifest, updatedAt: new Date().toISOString() }, null, 2)}\n`);
  for (const c of cases) manifest.cases[c.result.id] = { ...manifest.cases[c.result.id], ...c.result };

  const queue = [...todo];
  let failed = 0;
  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const { result, model, photos } = next;
      const spec = engine.build(next.input, presets);
      try {
        const output = await registry.get(model.provider).generateImage(
          {
            providerModelId: model.providerModelId,
            prompt: spec.positive,
            negativePrompt: spec.negative,
            referenceImages: spec.references.map((r) => photos.get(r.imageId)!),
            aspectRatio: spec.params.aspectRatio,
            quality: spec.params.quality,
            params: providerParams(model.params),
          },
          { signal: AbortSignal.timeout(model.timeoutMs) },
        );
        const image = output.images[0];
        if (!image) throw new Error('no image returned');
        const file = `${result.id}.${EXT[image.mimeType] ?? 'png'}`;
        writeFileSync(join(runDir, file), image.data);
        manifest.cases[result.id] = { ...result, file, inputTokens: output.usage?.inputTokens, outputTokens: output.usage?.outputTokens };
        console.warn(`  ✓ ${result.id}`);
      } catch (error) {
        failed += 1;
        const message = error instanceof Error ? error.message : String(error);
        manifest.cases[result.id] = { ...result, file: null, error: message };
        console.warn(`  ✗ ${result.id}: ${message}`);
      }
      save();
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  save();
  console.warn(`[eval] done: ${todo.length - failed} saved in eval/runs/${label}${failed ? `, ${failed} failed (run again to retry)` : ''}.`);
  if (failed) process.exitCode = 1;
}

/**
 * One look per product (with photos), written like the app does (ProductLookWriterV1, first text
 * model, 512 px copies of up to PRODUCT_LOOK_PHOTOS photos). Earlier looks of this run are reused.
 */
async function productLooks(
  products: readonly { id: string; brand: string; name: string; description: string | null }[],
  cached: Record<string, string>,
  env: { AI_FAKE_PROVIDERS: boolean; OPENAI_API_KEY?: string; OPENAI_PROJECT_ID?: string },
  dryRun: boolean,
): Promise<Record<string, string>> {
  const looks: Record<string, string> = { ...cached };
  const todo = products.filter((p) => !looks[p.id] && productPhotos(p.id).size > 0);
  if (todo.length === 0) return looks;
  if (dryRun) {
    console.warn(`[eval] --looks: ${todo.length} product looks to write (text model, a few cents); not written in a dry run.`);
    return looks;
  }
  const model = loadSeedModels().find((m) => m.capabilities.includes('text'));
  if (!model) throw new Error('No text model in the seed models');
  const registry = env.AI_FAKE_PROVIDERS
    ? new TextModelRegistry([], new FakeTextAdapter(fakeTextModelAnswer))
    : new TextModelRegistry([new OpenAITextAdapter({ apiKey: env.OPENAI_API_KEY!, project: env.OPENAI_PROJECT_ID })]);
  const writer = new ProductLookWriterV1();
  for (const product of todo) {
    const photos = [...productPhotos(product.id).values()].slice(0, PRODUCT_LOOK_PHOTOS);
    const images = await Promise.all(photos.map(async (photo) => ({ mimeType: 'image/webp', data: await createThumbnail(photo.data, 512) })));
    const request = writer.request({ name: product.name, brand: product.brand, description: product.description, photoCount: images.length });
    const answer = await registry
      .get(model.provider as ProviderId)
      .generateJson({ providerModelId: model.providerModelId, ...request, images, temperature: 0.2 }, { signal: AbortSignal.timeout(model.timeoutMs), meta: { modelKey: model.key, userId: null, kind: 'eval' } });
    looks[product.id] = writer.parse(answer.json);
    console.warn(`  look ${product.id}: ${looks[product.id]}`);
  }
  return looks;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
