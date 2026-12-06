import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { StoragePort } from '@ellie/storage';

/** Version-controlled example images: previews/<template id>.webp (512px, square). */
export const TEMPLATE_PREVIEWS_DIR = join(__dirname, '..', 'previews');
const PREFIX = 'templates/previews';

/** Content-addressed key: a regenerated image gets a new key, so cached URLs never show the old one. */
export function templatePreviewKey(templateId: string, data: Buffer): string {
  const hash = createHash('sha256').update(data).digest('hex').slice(0, 10);
  return `${PREFIX}/${templateId}-${hash}.webp`;
}

/** Template id → storage key of its example image, for every image in the folder. */
export function templatePreviewKeys(dir = TEMPLATE_PREVIEWS_DIR): Map<string, string> {
  const keys = new Map<string, string>();
  if (!existsSync(dir)) return keys;
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.webp'))) {
    const id = file.replace(/\.webp$/, '');
    keys.set(id, templatePreviewKey(id, readFileSync(join(dir, file))));
  }
  return keys;
}

/** Uploads the example images to this environment's storage (`pnpm db:seed`). Idempotent: existing objects are skipped. */
export async function seedTemplatePreviews(storage: StoragePort, dir = TEMPLATE_PREVIEWS_DIR): Promise<{ uploaded: number }> {
  let uploaded = 0;
  for (const [id, key] of templatePreviewKeys(dir)) {
    if (await storage.exists(key)) continue;
    await storage.putObject(key, readFileSync(join(dir, `${id}.webp`)), { contentType: 'image/webp', cacheControl: 'public, max-age=31536000, immutable' });
    uploaded++;
  }
  return { uploaded };
}
