import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createProviderRegistry } from '@ellie/ai-providers';
import { aiEnv, baseEnv, loadEnv } from '@ellie/config';
import { createThumbnail } from '@ellie/imaging';
import { loadSeedModels } from '@ellie/mod-models/server';
import { AvatarOptionData, type AvatarGroup, type PresetCategory, type PromptPreset } from '@ellie/mod-prompt-library/contracts';
import { PREVIEWS_DIR, loadSeedPresets } from '@ellie/mod-prompt-library/server';

/**
 * `pnpm presets:previews` — generates the example image of every Studio scene preset ONCE, into
 * modules/prompt-library/seed/previews (committed; `pnpm db:seed` uploads them per environment).
 *
 *   --force          regenerate images that already exist
 *   --only=styles    limit to categories (comma-separated) or one preset (styles/anime)
 *   --dry-run        list what would be generated and the cost, call nothing
 *
 * Every image shows the same neutral demo product, so tiles compare the preset and nothing else.
 * Refuses to run with AI_FAKE_PROVIDERS=true (it would commit placeholder squares).
 */
const env = loadEnv(baseEnv.extend(aiEnv.shape));
const CATEGORIES: PresetCategory[] = ['styles', 'lighting', 'camera', 'lenses', 'composition', 'environments', 'poses', 'avatars'];
const MODEL_KEY = 'google-gemini-3-1-flash-image';
const PRODUCT = 'a plain orange aluminium drink can with a simple white orange-slice logo and no other text';
const CONCURRENCY = 3;

const args = process.argv.slice(2);
const force = args.includes('--force');
const dryRun = args.includes('--dry-run');
const only = args.find((a) => a.startsWith('--only='))?.slice('--only='.length).split(',') ?? null;

/** How much of the person an avatar tile shows: the attribute must be easy to see. */
const AVATAR_FRAMING: Partial<Record<AvatarGroup, string>> = {
  height: 'full-body shot, standing, head to toe, the person fills the whole height of the frame',
  bodyType: 'full-body shot, standing, head to toe, the person fills the whole height of the frame',
  outfit: 'full-body shot, standing, head to toe, the person fills the whole height of the frame',
  eyeShape: 'tight close-up of the eyes and upper face',
  eyeColor: 'tight close-up of the eyes and upper face',
  features: 'close-up of the face',
  distinctiveFeatures: 'head-and-shoulders portrait',
  accessories: 'upper-body portrait with one hand visible',
  hairStyle: 'head-and-shoulders portrait, the whole hairstyle visible',
  hairColor: 'head-and-shoulders portrait',
};

/** Who shows an avatar option: its own gender (gender options), a gender it is for, else by group. */
function avatarSubject(preset: PromptPreset): string {
  const data = AvatarOptionData.parse(preset.data);
  if (data.group === 'gender') return preset.promptFragment;
  const gender = data.genders?.[0] ?? (['hairStyle', 'hairColor', 'distinctiveFeatures', 'accessories', 'outfit'].includes(data.group) || preset.sortOrder % 2 === 0 ? 'female' : 'male');
  return gender === 'female' ? 'a woman' : 'a man';
}

/** One prompt per category: the preset's own fragment applied to the same demo scene. */
function promptFor(preset: PromptPreset): string {
  const f = preset.promptFragment;
  if (preset.category === 'avatars') {
    const data = AvatarOptionData.parse(preset.data);
    const framing = AVATAR_FRAMING[data.group] ?? 'head-and-shoulders portrait';
    const who = data.group === 'gender' ? f : `${avatarSubject(preset)} in their late twenties, ${f}`;
    return (
      `A photorealistic studio photo, ${framing}, of ${who}. Plain light-grey seamless background, soft even light, natural relaxed expression, simple neutral clothing unless described. ` +
      'Exactly one person, one single photo (no collage, no split image, no interface, no colour swatches). The described detail must be clearly visible. Square image. No text, captions or watermarks.'
    );
  }
  const scene: Record<string, string> = {
    // Style first and stated as the medium: with the subject first, models default to a photo.
    styles: `${f} The whole image is made in this "${preset.label}" style (not a plain product photo). It shows ${PRODUCT} on a table, the hero of the image.`,
    lighting: `A product photo of ${PRODUCT} on a light wooden table against a plain wall. Lighting: ${f}`,
    camera: `A product photo of ${PRODUCT} on a kitchen counter with a few oranges. Camera: ${f}`,
    lenses: `A product photo of ${PRODUCT} on a kitchen counter with a few oranges. ${f}`,
    composition: `A product photo of ${PRODUCT} on a clean surface with soft light. Composition: ${f}`,
    environments: `A product photo of ${PRODUCT} placed naturally in this setting: ${f}`,
    poses: `A social-media photo of a friendly young woman with ${PRODUCT}, in a bright living room. Pose: ${f}`,
  };
  return `${scene[preset.category]} Square image. No added text, captions, watermarks or extra logos.`;
}

async function main() {
  const model = loadSeedModels().find((m) => m.key === MODEL_KEY)!;
  const presets = loadSeedPresets()
    .filter((p) => CATEGORIES.includes(p.category))
    .filter((p) => !only || only.includes(p.category) || only.includes(`${p.category}/${p.key}`))
    // newest version of each key
    .filter((p, _, all) => !all.some((o) => o.category === p.category && o.key === p.key && o.version > p.version))
    // the newest version decides; a disabled newest version (e.g. retired options) gets no preview
    .filter((p) => p.enabled && (p.category !== 'avatars' || AvatarOptionData.safeParse(p.data).success));
  const todo = presets.filter((p) => force || !existsSync(join(PREVIEWS_DIR, p.category, `${p.key}.webp`)));
  const perImage = (model.params.costPerImageUsd as number | undefined) ?? 0.08;
  console.warn(`[previews] ${todo.length} of ${presets.length} to generate with ${model.displayName} (≈ $${(todo.length * perImage).toFixed(2)})`);
  if (dryRun || todo.length === 0) {
    for (const p of todo) console.warn(`  ${p.category}/${p.key}`);
    return;
  }
  if (env.AI_FAKE_PROVIDERS) throw new Error('AI_FAKE_PROVIDERS=true would save placeholder squares. Set it to false to generate real previews.');

  const adapter = createProviderRegistry({ openaiApiKey: env.OPENAI_API_KEY, openaiProject: env.OPENAI_PROJECT_ID, googleApiKey: env.GOOGLE_AI_API_KEY, fake: false }).get(model.provider);
  const queue = [...todo];
  const failed: string[] = [];
  const worker = async () => {
    for (let preset = queue.shift(); preset; preset = queue.shift()) {
      const id = `${preset.category}/${preset.key}`;
      try {
        const result = await adapter.generateImage({ providerModelId: model.providerModelId, prompt: promptFor(preset), referenceImages: [], aspectRatio: '1:1', quality: 'standard' });
        const image = result.images[0];
        if (!image) throw new Error('no image returned');
        mkdirSync(join(PREVIEWS_DIR, preset.category), { recursive: true });
        writeFileSync(join(PREVIEWS_DIR, preset.category, `${preset.key}.webp`), await createThumbnail(image.data, 512));
        console.warn(`  ✓ ${id}`);
      } catch (error) {
        failed.push(id);
        console.warn(`  ✗ ${id}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  console.warn(`[previews] done: ${todo.length - failed.length} saved${failed.length ? `, ${failed.length} failed (run again to retry)` : ''}. Run pnpm db:seed to upload them.`);
  if (failed.length) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
