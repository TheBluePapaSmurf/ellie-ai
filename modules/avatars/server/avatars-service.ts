import { NotFoundError, newId } from '@ellie/core';
import type { DbClient } from '@ellie/db';
import type { GenerationRequester } from '@ellie/mod-generation/contracts';
import type { MediaAssetReader } from '@ellie/mod-media/contracts';
import { AvatarOptionData, type PresetSource } from '@ellie/mod-prompt-library/contracts';
import type { CachedUrlSigner } from '@ellie/storage';
import type { AvatarAttributes, AvatarDto, AvatarStatus, CreateAvatarInput, RegenerateAvatarInput } from '../contracts';
import { assertValidAttributes, compactAttributes } from '../domain/attributes';

export interface AvatarsServiceDeps {
  db: DbClient;
  generation: GenerationRequester;
  presets: PresetSource;
  assets: MediaAssetReader;
  urls: CachedUrlSigner;
}

/** Avatar Studio use cases. The portrait itself is produced by the generation pipeline. */
export class AvatarsService {
  constructor(private readonly deps: AvatarsServiceDeps) {}

  async list(userId: string): Promise<AvatarDto[]> {
    const rows = await this.deps.db.avatar.findMany({
      where: { userId, deletedAt: null },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: { id: true, name: true, attributes: true, status: true, portraitAssetId: true, createdAt: true },
    });
    // One asset query + one signing batch for all portraits.
    const assetIds = rows.flatMap((r) => (r.portraitAssetId ? [r.portraitAssetId] : []));
    const assets = new Map((await this.deps.assets.findMany(userId, assetIds)).map((a) => [a.id, a]));
    const keys = [...assets.values()].map((a) => a.variants['512']);
    const urls = new Map(keys.map((k, i) => [k, i]));
    const signed = await this.deps.urls.urlsFor(keys);
    return rows.map((r) => {
      const asset = r.portraitAssetId ? assets.get(r.portraitAssetId) : undefined;
      return {
        id: r.id,
        name: r.name,
        attributes: r.attributes as AvatarAttributes,
        status: r.status as AvatarStatus,
        portraitUrl: asset ? signed[urls.get(asset.variants['512'])!]! : null,
        createdAt: r.createdAt.toISOString(),
      };
    });
  }

  /** Creates the avatar and starts its portrait. If the portrait can't start (credits), nothing is kept. */
  async create(userId: string, input: CreateAvatarInput): Promise<AvatarDto> {
    await this.validate(input.attributes);
    const id = newId();
    const attributes = compactAttributes(input.attributes);
    await this.deps.db.avatar.create({
      data: { id, userId, name: input.name, attributes, status: 'generating', modelKey: input.modelKey },
    });
    try {
      await this.startPortrait(userId, id, input.name, attributes, input);
    } catch (error) {
      await this.deps.db.avatar.delete({ where: { id } });
      throw error;
    }
    return this.get(userId, id);
  }

  /** A new portrait for the same attributes (e.g. you didn't like the face). */
  async regenerate(userId: string, avatarId: string, input: RegenerateAvatarInput): Promise<AvatarDto> {
    const avatar = await this.requireOwned(userId, avatarId);
    await this.startPortrait(userId, avatarId, avatar.name, avatar.attributes as AvatarAttributes, input);
    return this.get(userId, avatarId);
  }

  async rename(userId: string, avatarId: string, name: string): Promise<AvatarDto> {
    await this.requireOwned(userId, avatarId);
    await this.deps.db.avatar.update({ where: { id: avatarId }, data: { name } });
    return this.get(userId, avatarId);
  }

  async remove(userId: string, avatarId: string): Promise<void> {
    const { count } = await this.deps.db.avatar.updateMany({
      where: { id: avatarId, userId, deletedAt: null },
      data: { deletedAt: new Date() },
    });
    if (count === 0) throw new NotFoundError('Avatar', avatarId);
  }

  private async startPortrait(
    userId: string,
    avatarId: string,
    name: string,
    attributes: AvatarAttributes,
    model: { modelKey: string; quality: string },
  ): Promise<void> {
    // Record the job first: the portrait may finish (and notify us) before the request even returns.
    const jobId = newId();
    const previous = await this.deps.db.avatar.findUniqueOrThrow({ where: { id: avatarId }, select: { status: true, pendingJobId: true } });
    await this.deps.db.avatar.update({
      where: { id: avatarId },
      data: { status: 'generating', pendingJobId: jobId, modelKey: model.modelKey },
    });
    try {
      await this.deps.generation.requestAvatarPortrait({ jobId, userId, avatarId, name, attributes, modelKey: model.modelKey, quality: model.quality });
    } catch (error) {
      await this.deps.db.avatar.update({ where: { id: avatarId }, data: { status: previous.status, pendingJobId: previous.pendingJobId } });
      throw error;
    }
  }

  private async get(userId: string, avatarId: string): Promise<AvatarDto> {
    const avatar = (await this.list(userId)).find((a) => a.id === avatarId);
    if (!avatar) throw new NotFoundError('Avatar', avatarId);
    return avatar;
  }

  private async requireOwned(userId: string, avatarId: string) {
    const avatar = await this.deps.db.avatar.findFirst({ where: { id: avatarId, userId, deletedAt: null } });
    if (!avatar) throw new NotFoundError('Avatar', avatarId);
    return avatar;
  }

  private async validate(attributes: AvatarAttributes): Promise<void> {
    const options = (await this.deps.presets.all())
      .filter((p) => p.category === 'avatars')
      .flatMap((p) => {
        const data = AvatarOptionData.safeParse(p.data);
        return data.success ? [{ key: p.key, group: data.data.group, genders: data.data.genders, gender: data.data.gender }] : [];
      });
    assertValidAttributes(attributes, options);
  }
}
