import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DbClient } from '@ellie/db';
import type { StoragePort } from '@ellie/storage';
import { PresetCategory } from '../contracts';

/** Version-controlled example images: seed/previews/<category>/<key>.webp (512px, square). */
export const PREVIEWS_DIR = join(__dirname, '..', 'seed', 'previews');
const PREFIX = 'presets/previews';

/** Content-addressed key: a regenerated image gets a new key, so cached URLs never show the old one. */
export function previewStorageKey(category: string, key: string, data: Buffer): string {
  const hash = createHash('sha256').update(data).digest('hex').slice(0, 10);
  return `${PREFIX}/${category}/${key}-${hash}.webp`;
}

/**
 * Uploads the example images to this environment's storage and links them to every version of
 * their preset. Idempotent and cheap: existing objects are skipped, links only change when the
 * image changed. A preview an admin set by hand (outside presets/previews/) is left alone.
 */
export async function seedPresetPreviews(db: DbClient, storage: StoragePort, dir = PREVIEWS_DIR): Promise<{ linked: number; uploaded: number }> {
  let linked = 0;
  let uploaded = 0;
  for (const category of PresetCategory.options) {
    const folder = join(dir, category);
    if (!existsSync(folder)) continue;
    for (const file of readdirSync(folder).filter((f) => f.endsWith('.webp'))) {
      const key = file.replace(/\.webp$/, '');
      const data = readFileSync(join(folder, file));
      const storageKey = previewStorageKey(category, key, data);
      if (!(await storage.exists(storageKey))) {
        await storage.putObject(storageKey, data, { contentType: 'image/webp', cacheControl: 'public, max-age=31536000, immutable' });
        uploaded++;
      }
      const { count } = await db.promptPreset.updateMany({
        where: {
          category,
          key,
          OR: [{ previewImageKey: null }, { previewImageKey: { startsWith: `${PREFIX}/`, not: storageKey } }],
        },
        data: { previewImageKey: storageKey },
      });
      linked += count;
    }
  }
  return { linked, uploaded };
}
