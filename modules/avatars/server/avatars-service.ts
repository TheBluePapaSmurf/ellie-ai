import { NotFoundError, ValidationError, newId, planImageList, uploadPrefix } from '@ellie/core';
import { Prisma, type DbClient } from '@ellie/db';
import { IngestError, ingestUploadedImage, type IngestProblem } from '@ellie/imaging';
import type { GenerationRequester } from '@ellie/mod-generation/contracts';
import { MEDIA_TOPIC, type MediaAssetReader, type MediaJob } from '@ellie/mod-media/contracts';
import { supportsReferenceRole, type ModelSource } from '@ellie/mod-models/contracts';
import { AvatarOptionData, type PresetSource } from '@ellie/mod-prompt-library/contracts';
import { writeOutbox } from '@ellie/queue';
import type { CachedUrlSigner, StoragePort } from '@ellie/storage';
import {
  MAX_PHOTO_BYTES,
  MAX_SELF_PHOTOS,
  MIN_SELF_PHOTOS,
  MIN_SELF_PHOTO_SIDE,
  SELF_AVATAR_CONSENT_VERSION,
  type AvatarAttributes,
  type AvatarDto,
  type AvatarKind,
  type AvatarStatus,
  type CreateAvatarInput,
  type CreateAvatarUploadInput,
  type CreateSelfAvatarInput,
  type RegenerateAvatarInput,
  type UpdateSelfAvatarInput,
} from '../contracts';
import { assertValidAttributes, compactAttributes } from '../domain/attributes';

export interface AvatarsServiceDeps {
  db: DbClient;
  generation: GenerationRequester;
  presets: PresetSource;
  assets: MediaAssetReader;
  urls: CachedUrlSigner;
  storage: StoragePort;
  models: ModelSource;
}

export interface UploadTicketDto {
  uploadKey: string;
  url: string;
  method: 'PUT' | 'POST';
  headers: Record<string, string>;
  expiresAt: string;
}

const UPLOAD_TTL_SECONDS = 15 * 60;

const PHOTO_PROBLEMS: Record<IngestProblem, string> = {
  missing: 'A photo upload has expired or is missing. Add the photo again.',
  'too-large': 'Photos can be at most 10 MB',
  unsupported: 'Use a JPG, PNG or WebP photo',
  'too-small': `Use a sharper, larger photo (at least ${MIN_SELF_PHOTO_SIDE} px on the shortest side)`,
};

interface StoredPhoto {
  id: string;
  position: number;
  storageKey: string;
  thumbKey: string;
  contentType: string;
  width: number;
  height: number;
  sizeBytes: number;
  sha256?: string;
}

const PHOTO_SELECT = { id: true, position: true, storageKey: true, thumbKey: true, contentType: true, width: true, height: true, sizeBytes: true } as const;

/** Avatar Studio use cases. The portrait itself is produced by the generation pipeline. */
export class AvatarsService {
  constructor(private readonly deps: AvatarsServiceDeps) {}

  async list(userId: string): Promise<AvatarDto[]> {
    const rows = await this.deps.db.avatar.findMany({
      where: { userId, deletedAt: null },
      // The user's own avatar first, then newest first.
      orderBy: [{ kind: 'desc' }, { createdAt: 'desc' }],
      take: 100,
      select: {
        id: true,
        kind: true,
        name: true,
        notes: true,
        attributes: true,
        status: true,
        portraitAssetId: true,
        createdAt: true,
        photos: { select: { id: true, thumbKey: true, width: true, height: true }, orderBy: { position: 'asc' } },
      },
    });
    // One asset query + one signing batch for all portraits and photo thumbnails.
    const assetIds = rows.flatMap((r) => (r.portraitAssetId ? [r.portraitAssetId] : []));
    const assets = new Map((await this.deps.assets.findMany(userId, assetIds)).map((a) => [a.id, a]));
    const keys = [...[...assets.values()].map((a) => a.variants['512']), ...rows.flatMap((r) => r.photos.map((p) => p.thumbKey))];
    const urls = new Map(keys.map((k, i) => [k, i]));
    const signed = await this.deps.urls.urlsFor(keys);
    const url = (key: string) => signed[urls.get(key)!]!;
    return rows.map((r) => {
      const asset = r.portraitAssetId ? assets.get(r.portraitAssetId) : undefined;
      const kind: AvatarKind = r.kind === 'self' ? 'self' : 'fictional';
      return {
        id: r.id,
        kind,
        name: r.name,
        attributes: r.attributes as AvatarAttributes,
        status: r.status as AvatarStatus,
        portraitUrl: asset ? url(asset.variants['512']) : null,
        createdAt: r.createdAt.toISOString(),
        ...(kind === 'self'
          ? { notes: r.notes, photos: r.photos.map((p) => ({ id: p.id, width: p.width, height: p.height, thumbUrl: url(p.thumbKey) })) }
          : {}),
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
      await this.startPortrait(userId, id, input);
    } catch (error) {
      await this.deps.db.avatar.delete({ where: { id } });
      throw error;
    }
    return this.get(userId, id);
  }

  // ---- Self avatar: the user, from their own photos ----

  /** A signed URL for one photo upload (the browser sends the file straight to storage). */
  async createUpload(userId: string, input: CreateAvatarUploadInput): Promise<UploadTicketDto> {
    const uploadKey = `${uploadPrefix(userId)}${newId()}`;
    const ticket = await this.deps.storage.createUploadUrl(uploadKey, input.contentType, UPLOAD_TTL_SECONDS);
    return { uploadKey, url: ticket.url, method: ticket.method === 'POST' ? 'POST' : 'PUT', headers: ticket.headers, expiresAt: ticket.expiresAt.toISOString() };
  }

  /**
   * The user's own avatar (one per account). Stores the photos and the consent, then starts the
   * portrait from the photos. If anything fails, nothing is kept (rows and stored photos).
   */
  async createSelf(userId: string, input: CreateSelfAvatarInput): Promise<AvatarDto> {
    await this.assertSelfReady(userId, input);
    const existing = await this.deps.db.avatar.findFirst({ where: { userId, kind: 'self', deletedAt: null }, select: { id: true } });
    if (existing) throw new ValidationError('You already have your own avatar. Update its photos instead.');

    const id = newId();
    const plan = planImageList(input.photos, [], userId, { min: MIN_SELF_PHOTOS, max: MAX_SELF_PHOTOS, noun: 'avatar' });
    const photos = await this.ingestPhotos(userId, id, plan.add);
    try {
      await this.deps.db.avatar.create({
        data: {
          id,
          userId,
          kind: 'self',
          name: input.name,
          notes: input.notes || null,
          attributes: compactAttributes(input.attributes as AvatarAttributes),
          status: 'generating',
          modelKey: input.modelKey,
          consentAt: new Date(),
          consentVersion: SELF_AVATAR_CONSENT_VERSION,
          photos: { create: photos.map(({ sha256: _sha, ...photo }) => photo) },
        },
      });
    } catch (error) {
      await this.deleteObjects(photos);
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ValidationError('You already have your own avatar. Update its photos instead.');
      }
      throw error;
    }
    try {
      await this.startPortrait(userId, id, input);
    } catch (error) {
      await this.deps.db.avatar.delete({ where: { id } }); // photos cascade
      await this.deleteObjects(photos);
      throw error;
    }
    return this.get(userId, id);
  }

  /** New photos and/or description for the user's own avatar (consent again), then a new portrait. */
  async updateSelf(userId: string, avatarId: string, input: UpdateSelfAvatarInput): Promise<AvatarDto> {
    await this.assertSelfReady(userId, input);
    const avatar = await this.deps.db.avatar.findFirst({
      where: { id: avatarId, userId, kind: 'self', deletedAt: null },
      select: { id: true, photos: { select: PHOTO_SELECT } },
    });
    if (!avatar) throw new NotFoundError('Avatar', avatarId);

    const plan = planImageList(input.photos, avatar.photos, userId, { min: MIN_SELF_PHOTOS, max: MAX_SELF_PHOTOS, noun: 'avatar' });
    const added = await this.ingestPhotos(userId, avatarId, plan.add);
    const removed = avatar.photos.filter((p) => plan.remove.includes(p.id));
    try {
      await this.deps.db.$transaction(async (tx) => {
        if (plan.remove.length > 0) await tx.avatarPhoto.deleteMany({ where: { avatarId, id: { in: plan.remove } } });
        for (const { id, position } of plan.keep) await tx.avatarPhoto.update({ where: { id, avatarId }, data: { position } });
        if (added.length > 0) await tx.avatarPhoto.createMany({ data: added.map(({ sha256: _sha, ...p }) => ({ ...p, avatarId })) });
        await tx.avatar.update({
          where: { id: avatarId },
          data: {
            name: input.name,
            notes: input.notes || null,
            attributes: compactAttributes(input.attributes as AvatarAttributes),
            consentAt: new Date(),
            consentVersion: SELF_AVATAR_CONSENT_VERSION,
          },
        });
        // Removed photos leave storage too (worker, retried until done).
        if (removed.length > 0) await writeOutbox(tx, [purgeMessage(userId, removed)]);
      });
    } catch (error) {
      await this.deleteObjects(added);
      throw error;
    }
    await this.startPortrait(userId, avatarId, input);
    return this.get(userId, avatarId);
  }

  /** A new portrait for the same attributes (e.g. you didn't like the face). */
  async regenerate(userId: string, avatarId: string, input: RegenerateAvatarInput): Promise<AvatarDto> {
    await this.requireOwned(userId, avatarId);
    await this.startPortrait(userId, avatarId, input);
    return this.get(userId, avatarId);
  }

  async rename(userId: string, avatarId: string, name: string): Promise<AvatarDto> {
    await this.requireOwned(userId, avatarId);
    await this.deps.db.avatar.update({ where: { id: avatarId }, data: { name } });
    return this.get(userId, avatarId);
  }

  /**
   * Fictional avatars are hidden (soft delete). The user's own avatar is removed for real: the row,
   * the photo rows and, via the worker, every stored photo and the portrait.
   */
  async remove(userId: string, avatarId: string): Promise<void> {
    const avatar = await this.deps.db.avatar.findFirst({
      where: { id: avatarId, userId, deletedAt: null },
      select: { kind: true, portraitAssetId: true, photos: { select: PHOTO_SELECT } },
    });
    if (!avatar) throw new NotFoundError('Avatar', avatarId);
    if (avatar.kind !== 'self') {
      await this.deps.db.avatar.update({ where: { id: avatarId }, data: { deletedAt: new Date() } });
      return;
    }
    await this.deps.db.$transaction(async (tx) => {
      await tx.avatar.delete({ where: { id: avatarId } });
      await writeOutbox(tx, [purgeMessage(userId, avatar.photos, avatar.portraitAssetId ? [avatar.portraitAssetId] : [])]);
    });
  }

  private async startPortrait(userId: string, avatarId: string, model: { modelKey: string; quality: string }): Promise<void> {
    // Record the job first: the portrait may finish (and notify us) before the request even returns.
    const jobId = newId();
    const previous = await this.deps.db.avatar.findUniqueOrThrow({
      where: { id: avatarId },
      select: { status: true, pendingJobId: true, kind: true, name: true, notes: true, attributes: true, photos: { select: PHOTO_SELECT, orderBy: { position: 'asc' } } },
    });
    await this.deps.db.avatar.update({ where: { id: avatarId }, data: { status: 'generating', pendingJobId: jobId, modelKey: model.modelKey } });
    try {
      await this.deps.generation.requestAvatarPortrait({
        jobId,
        userId,
        avatarId,
        name: previous.name,
        attributes: previous.attributes as AvatarAttributes,
        kind: previous.kind === 'self' ? 'self' : 'fictional',
        notes: previous.notes,
        photos: previous.photos.map((p) => ({ imageId: p.id, storageKey: p.storageKey, contentType: p.contentType })),
        modelKey: model.modelKey,
        quality: model.quality,
      });
    } catch (error) {
      await this.deps.db.avatar.update({ where: { id: avatarId }, data: { status: previous.status, pendingJobId: previous.pendingJobId } });
      throw error;
    }
  }

  /** Attributes must be real avatar presets, and the model must be able to keep a real face. */
  private async assertSelfReady(_userId: string, input: CreateSelfAvatarInput): Promise<void> {
    await this.validate(input.attributes as AvatarAttributes);
    const model = await this.deps.models.get(input.modelKey).catch(() => {
      throw new ValidationError('Choose an available model');
    });
    if (!supportsReferenceRole(model, 'AVATAR_IDENTITY_REFERENCE')) {
      throw new ValidationError(`${model.displayName} can’t keep your face. Choose a model that supports your own avatar.`);
    }
  }

  /** Stores every new photo (size and type checked); refuses the same photo twice. Nothing is kept on failure. */
  private async ingestPhotos(userId: string, avatarId: string, uploads: readonly { uploadKey: string; position: number }[]): Promise<StoredPhoto[]> {
    const results = await Promise.allSettled(
      uploads.map(async ({ uploadKey, position }) => {
        const id = newId();
        const image = await ingestUploadedImage(this.deps.storage, uploadKey, {
          maxBytes: MAX_PHOTO_BYTES,
          minShortSide: MIN_SELF_PHOTO_SIDE,
          keys: (ext) => selfPhotoKeys(userId, avatarId, id, ext),
        }).catch((error: unknown) => {
          throw error instanceof IngestError ? new ValidationError(PHOTO_PROBLEMS[error.problem]) : error;
        });
        return { id, position, ...image };
      }),
    );
    const done = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
    const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    const hashes = done.map((p) => p.sha256);
    const duplicate = new Set(hashes).size !== hashes.length;
    if (failed || duplicate) {
      await this.deleteObjects(done);
      throw failed ? failed.reason : new ValidationError('The same photo is added twice. Use different photos of yourself.');
    }
    for (const { uploadKey } of uploads) void this.deps.storage.deleteObject(uploadKey).catch(() => undefined);
    return done;
  }

  private async deleteObjects(photos: readonly { storageKey: string; thumbKey: string }[]): Promise<void> {
    await Promise.all(photos.flatMap((p) => [p.storageKey, p.thumbKey]).map((key) => this.deps.storage.deleteObject(key).catch(() => undefined)));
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

function selfPhotoKeys(userId: string, avatarId: string, photoId: string, extension: string) {
  const base = `users/${userId}/avatars/${avatarId}/photos/${photoId}`;
  return { original: `${base}.${extension}`, thumb: `${base}_512.webp` };
}

function purgeMessage(userId: string, photos: readonly { storageKey: string; thumbKey: string }[], avatarAssetIds: string[] = []) {
  const job: MediaJob = { type: 'purge-objects', userId, keys: photos.flatMap((p) => [p.storageKey, p.thumbKey]), avatarAssetIds };
  return { topic: MEDIA_TOPIC, dedupeKey: `purge-objects-${newId()}`, payload: job };
}
