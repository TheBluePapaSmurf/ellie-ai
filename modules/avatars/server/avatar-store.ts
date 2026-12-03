import type { AvatarAttributeValues } from '@ellie/mod-prompt-library/contracts';
import type { DbClient } from '@ellie/db';
import type { AvatarForGeneration, AvatarSource, GenerationCompletionListener, GenerationItemFinished } from '@ellie/mod-generation/contracts';
import type { MediaAssetReader } from '@ellie/mod-media/contracts';

/** Implements generation's AvatarSource port: an avatar plus its identity portrait file. */
export class PrismaAvatarSource implements AvatarSource {
  constructor(
    private readonly db: DbClient,
    private readonly assets: MediaAssetReader,
  ) {}

  async getForGeneration(userId: string, avatarId: string): Promise<AvatarForGeneration | null> {
    const avatar = await this.db.avatar.findFirst({
      where: { id: avatarId, userId, deletedAt: null },
      select: {
        id: true,
        kind: true,
        name: true,
        notes: true,
        attributes: true,
        portraitAssetId: true,
        photos: { select: { id: true, storageKey: true, contentType: true }, orderBy: { position: 'asc' } },
      },
    });
    if (!avatar) return null;
    const [portrait] = avatar.portraitAssetId ? await this.assets.findMany(userId, [avatar.portraitAssetId]) : [];
    return {
      id: avatar.id,
      kind: avatar.kind === 'self' ? 'self' : 'fictional',
      name: avatar.name,
      notes: avatar.notes,
      photos: avatar.photos.map((p) => ({ imageId: p.id, storageKey: p.storageKey, contentType: p.contentType })),
      attributes: avatar.attributes as AvatarAttributeValues,
      portrait: portrait ? { imageId: portrait.id, storageKey: portrait.storageKey, contentType: portrait.contentType } : null,
    };
  }
}

/**
 * Listens for finished portrait generations. Guarded by `pendingJobId`, so a late or repeated
 * notification for an older job never overwrites a newer portrait.
 */
export class AvatarPortraitListener implements GenerationCompletionListener {
  constructor(private readonly db: DbClient) {}

  async onItemFinished(event: GenerationItemFinished): Promise<void> {
    if (event.purpose !== 'avatar' || !event.subjectId) return;
    if (event.status === 'succeeded' && event.assetId) {
      await this.db.avatar.updateMany({
        where: { id: event.subjectId, userId: event.userId, pendingJobId: event.jobId },
        data: { status: 'ready', portraitAssetId: event.assetId, pendingJobId: null },
      });
      return;
    }
    // Failed: keep the previous portrait if there is one.
    const avatar = await this.db.avatar.findFirst({
      where: { id: event.subjectId, userId: event.userId, pendingJobId: event.jobId },
      select: { portraitAssetId: true },
    });
    if (!avatar) return;
    await this.db.avatar.update({
      where: { id: event.subjectId },
      data: { status: avatar.portraitAssetId ? 'ready' : 'failed', pendingJobId: null },
    });
  }
}
