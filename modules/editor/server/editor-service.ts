import { NotFoundError, ValidationError } from '@ellie/core';
import type { DbClient } from '@ellie/db';
import type { MediaAssetReader, MediaAssetWriter } from '@ellie/mod-media/contracts';
import { SafeAreaData, TypographyData, type PresetSource } from '@ellie/mod-prompt-library/contracts';
import type { CachedUrlSigner, StoragePort } from '@ellie/storage';
import { EditDocument, type EditDto, type OverlayApplier } from '../contracts';
import { defaultLayers, type TypographyStyle } from '../domain/default-layers';
import { renderEdit } from './renderer';

export interface EditorServiceDeps {
  db: DbClient;
  assets: MediaAssetReader;
  media: MediaAssetWriter;
  storage: StoragePort;
  urls: CachedUrlSigner;
  presets: PresetSource;
}

/** Edit use cases, shared by the API (manual edits) and the worker (overlay text mode). */
export class EditorService implements OverlayApplier {
  constructor(private readonly deps: EditorServiceDeps) {}

  async get(userId: string, assetId: string): Promise<EditDto> {
    const asset = await this.requireAsset(userId, assetId);
    const edit = await this.deps.db.mediaEdit.findFirst({ where: { assetId, userId }, select: { document: true } });
    const document = edit ? EditDocument.parse(edit.document) : { version: 1 as const, layers: [] };
    return {
      assetId,
      width: asset.width,
      height: asset.height,
      baseImageUrl: await this.deps.urls.urlFor(asset.variants['1024']),
      document,
      edited: Boolean(edit && document.layers.length > 0),
    };
  }

  /** Validates, renders on the ORIGINAL and stores the result as the asset's display version. */
  async save(userId: string, assetId: string, input: unknown): Promise<EditDto> {
    const parsed = EditDocument.safeParse(input);
    if (!parsed.success) throw new ValidationError(parsed.error.issues[0]?.message ?? 'Invalid edit');
    const document = parsed.data;
    const asset = await this.requireAsset(userId, assetId);

    if (document.layers.length === 0) {
      await this.deps.media.setDisplayVersion(userId, assetId, null);
    } else {
      const original = await this.deps.storage.getObject(asset.storageKey);
      const output = /\.jpe?g$/i.test(asset.storageKey) ? 'image/jpeg' : 'image/png';
      await this.deps.media.setDisplayVersion(userId, assetId, await renderEdit(original, document, output));
    }
    await this.deps.db.mediaEdit.upsert({
      where: { assetId },
      create: { assetId, userId, document },
      update: { document, revision: { increment: 1 } },
    });
    return this.get(userId, assetId);
  }

  async revert(userId: string, assetId: string): Promise<EditDto> {
    return this.save(userId, assetId, { version: 1, layers: [] });
  }

  async applyTextOverlay(input: Parameters<OverlayApplier['applyTextOverlay']>[0]): Promise<void> {
    const presets = await this.deps.presets.all();
    const styles: TypographyStyle[] = presets
      .filter((p) => p.category === 'typography')
      .flatMap((p) => {
        const data = TypographyData.safeParse(p.data);
        return data.success ? [{ key: p.key, data: data.data }] : [];
      });
    const safeAreas = presets
      .filter((p) => p.category === 'safe-areas')
      .flatMap((p) => {
        const data = SafeAreaData.safeParse(p.data);
        return data.success ? [data.data] : [];
      });
    const safeArea =
      safeAreas.find((s) => s.platform === 'tiktok' && s.aspectRatio === input.aspectRatio) ??
      safeAreas.find((s) => s.aspectRatio === input.aspectRatio) ??
      null;
    const layers = defaultLayers(input.content, styles, safeArea, input.palette);
    if (layers.length > 0) await this.save(input.userId, input.assetId, { version: 1, layers });
  }

  private async requireAsset(userId: string, assetId: string) {
    const [asset] = await this.deps.assets.findMany(userId, [assetId]);
    if (!asset) throw new NotFoundError('Image', assetId);
    return asset;
  }
}
