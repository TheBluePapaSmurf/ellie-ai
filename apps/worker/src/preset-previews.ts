import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createProviderRegistry } from '@ellie/ai-providers';
import { aiEnv, baseEnv, loadEnv } from '@ellie/config';
import { createThumbnail } from '@ellie/imaging';
import { estimatedImageCostUsd } from '@ellie/mod-models/contracts';
import { loadSeedModels } from '@ellie/mod-models/server';
import { AvatarOptionData, type AvatarGroup, type PresetCategory, type PromptPreset } from '@ellie/mod-prompt-library/contracts';
import { PREVIEWS_DIR, loadSeedPresets } from '@ellie/mod-prompt-library/server';
import { TEMPLATE_PREVIEWS_DIR } from '@ellie/mod-templates/server';

/**
 * `pnpm presets:previews` — generates the example image of every Studio scene preset ONCE, into
 * modules/prompt-library/seed/previews, and of every template (`--only=templates`) into
 * modules/templates/previews (both committed; `pnpm db:seed` uploads them per environment).
 *
 *   --force          regenerate images that already exist
 *   --only=styles    limit to categories (comma-separated), one preset (styles/anime), templates or one template (templates/whatsapp-status)
 *   --dry-run        list what would be generated and the cost, call nothing
 *
 * Every image shows the same neutral demo product, so tiles compare the preset and nothing else.
 * Refuses to run with AI_FAKE_PROVIDERS=true (it would commit placeholder squares).
 */
const env = loadEnv(baseEnv.extend(aiEnv.shape));
const CATEGORIES: PresetCategory[] = ['styles', 'lighting', 'camera', 'lenses', 'composition', 'environments', 'poses', 'avatars'];
const MODEL_KEY = 'openai-gpt-image-2-5-flare';
const PRODUCT = 'a plain orange aluminium drink can with a simple white orange-slice logo and no other text';
const CONCURRENCY = 3;

interface Job {
  id: string;
  prompt: string;
  dir: string;
  file: string;
}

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

/** One example per template, with the same demo product, so a tile shows what kind of post it makes. */
const TEMPLATE_PROMPTS: Record<string, string> = {
  'product-only':
    `A clean, realistic e-commerce product photo of ${PRODUCT}, alone as the hero on a light surface in a bright studio, soft even light, eye-level, centred. No people, no hands.`,
  'person-with-product':
    `A realistic lifestyle social-media photo of a friendly young woman in a cosy bedroom, holding ${PRODUCT} next to her face and smiling at the camera, soft natural window light. The product is clearly visible.`,
  'whatsapp-status':
    `A casual vertical phone snapshot in UGC style: a hand holds ${PRODUCT} close to the camera in a home kitchen, natural daylight, slightly imperfect framing like a real phone photo. Large empty space at the top with a bold rounded price sticker reading "€ 1,99". No app interface.`,
  'whatsapp-chat':
    `A realistic vertical smartphone screenshot of a WhatsApp-style chat in Dutch with a friend named "Fleur": light beige patterned background, white bubbles on the left and green bubbles on the right with small times and blue ticks. ` +
    `The friend asks how her skin looks so smooth; the reply sends a product card with a photo of ${PRODUCT}, a bold title and one short line; the friend can't believe it; the last green message says "Tik hieronder op het winkelmandje." ` +
    `Flat, crisp phone UI, no phone frame, no WhatsApp logo.`,
  'product-carousel':
    `Three tall social-media slides shown side by side as one image, with thin white gaps between them, telling one short story with the same young woman in all three: ` +
    `slide 1, she looks hot and tired on a sunny afternoon, headline "The problem:"; ` +
    `slide 2, she smiles holding ${PRODUCT}, headline "The solution"; ` +
    `slide 3, ${PRODUCT} as the hero with three small benefit icons and a wide button reading "Shop now". Clean, bold, consistent design.`,
};

/** Template previews to make: all, or the ones --only names (templates, templates/<id>). */
function templateTodo(): string[] {
  const wanted = Object.keys(TEMPLATE_PROMPTS).filter((id) => !only || only.includes('templates') || only.includes(`templates/${id}`));
  return wanted.filter((id) => force || !existsSync(join(TEMPLATE_PREVIEWS_DIR, `${id}.webp`)));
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
  const todo: Job[] = [
    ...presets
      .filter((p) => force || !existsSync(join(PREVIEWS_DIR, p.category, `${p.key}.webp`)))
      .map((p) => ({ id: `${p.category}/${p.key}`, prompt: promptFor(p), dir: join(PREVIEWS_DIR, p.category), file: `${p.key}.webp` })),
    ...templateTodo().map((id) => ({ id: `templates/${id}`, prompt: `${TEMPLATE_PROMPTS[id]} Square image. No watermarks or extra logos.`, dir: TEMPLATE_PREVIEWS_DIR, file: `${id}.webp` })),
  ];
  const perImage = estimatedImageCostUsd(model) ?? 0.08;
  console.warn(`[previews] ${todo.length} to generate with ${model.displayName} (≈ $${(todo.length * perImage).toFixed(2)})`);
  if (dryRun || todo.length === 0) {
    for (const job of todo) console.warn(`  ${job.id}`);
    return;
  }
  if (env.AI_FAKE_PROVIDERS) throw new Error('AI_FAKE_PROVIDERS=true would save placeholder squares. Set it to false to generate real previews.');

  const adapter = createProviderRegistry({ openaiApiKey: env.OPENAI_API_KEY, openaiProject: env.OPENAI_PROJECT_ID, fake: false }).get(model.provider);
  const queue = [...todo];
  const failed: string[] = [];
  const worker = async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      const { id } = job;
      try {
        const result = await adapter.generateImage({ providerModelId: model.providerModelId, prompt: job.prompt, referenceImages: [], aspectRatio: '1:1', quality: 'standard' });
        const image = result.images[0];
        if (!image) throw new Error('no image returned');
        mkdirSync(job.dir, { recursive: true });
        writeFileSync(join(job.dir, job.file), await createThumbnail(image.data, 512));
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
