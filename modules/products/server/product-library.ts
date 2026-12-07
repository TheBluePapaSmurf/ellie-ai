import { newId } from '@ellie/core';
import { Prisma, type DbClient } from '@ellie/db';
import type { CustomPlanListener, CustomPlanMembers } from '@ellie/mod-custom-plans/contracts';
import type { Logger } from '@ellie/observability';
import { writeOutbox } from '@ellie/queue';
import type { StoragePort } from '@ellie/storage';
import { PRODUCTS_TOPIC, type ProductsJob } from '../contracts';
import { productImageKeys } from '../domain/image-plan';
import {
  freshLibrarySnapshot,
  planCopy,
  readLibrarySnapshot,
  removeWithSource,
  type LibraryCopy,
  type LibrarySource,
  type LibraryValues,
} from '../domain/library-sync';
import type { ProductImageRecord, ProductRepository } from '../domain/ports';

/** A burst of edits gives one sync: messages wait this long and share a key per minute. */
const DEBOUNCE_MS = 20_000;

export interface ProductLibraryDeps {
  db: DbClient;
  repo: ProductRepository;
  storage: StoragePort;
  members: Pick<CustomPlanMembers, 'membersOf' | 'libraryAdmins'>;
  logger: Logger;
  /** Drops cached signed URLs of deleted photos (API and worker share the Redis cache). */
  forgetUrls?: (keys: string[]) => Promise<void>;
  now?: () => Date;
}

const IMAGE_SELECT = { id: true, position: true, storageKey: true, thumbKey: true, contentType: true, width: true, height: true, sizeBytes: true } as const;
const VALUES_SELECT = { id: true, name: true, brand: true, description: true, priceCents: true, tiktokProductId: true, brandStyle: true } as const;

interface SourceRow extends LibrarySource {
  images: ProductImageRecord[];
}

export interface LibrarySyncCounts {
  created: number;
  updated: number;
  removed: number;
  failed: number;
}

/**
 * The shared product library of custom plans: every member gets their OWN copy (rows and photo
 * objects) of the products of the admin who assigned their plan. The sync follows the admin
 * where the member didn't change anything (domain/library-sync.ts) and never re-adds a copy the
 * member deleted. Runs in the worker; the API only queues it (`requestSync`).
 */
export class ProductLibrary {
  private readonly now: () => Date;

  constructor(private readonly deps: ProductLibraryDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  // ---- Queueing (API) ----

  /** After a product change: queue a sync of this user's members (nothing when nobody follows them). */
  async requestSync(sourceUserId: string): Promise<void> {
    if ((await this.deps.members.membersOf(sourceUserId)).length === 0) return;
    await queueLibrarySync(this.deps.db, { type: 'library-sync', sourceUserId, memberId: null }, this.now());
  }

  // ---- Sync (worker) ----

  /** Every admin's library to every member (the hourly safety net). */
  async syncAll(): Promise<void> {
    for (const adminId of await this.deps.members.libraryAdmins()) await this.syncSource(adminId);
  }

  /** The admin's library to all their members, or to one member (who must still be theirs). */
  async syncSource(sourceUserId: string, onlyMember: string | null = null): Promise<LibrarySyncCounts> {
    const members = (await this.deps.members.membersOf(sourceUserId)).filter((id) => !onlyMember || id === onlyMember);
    const total: LibrarySyncCounts = { created: 0, updated: 0, removed: 0, failed: 0 };
    if (members.length === 0) return total;
    const sources = await this.sources(sourceUserId);
    for (const memberId of members) {
      const counts = await this.syncMember(memberId, sources);
      total.created += counts.created;
      total.updated += counts.updated;
      total.removed += counts.removed;
      total.failed += counts.failed;
    }
    if (total.created + total.updated + total.removed + total.failed > 0) {
      this.deps.logger.info({ sourceUserId, members: members.length, ...total }, 'product library synced');
    }
    return total;
  }

  private async syncMember(memberId: string, sources: SourceRow[]): Promise<LibrarySyncCounts> {
    const counts: LibrarySyncCounts = { created: 0, updated: 0, removed: 0, failed: 0 };
    const copies = await this.copies(memberId);
    const bySource = new Map(copies.map((c) => [c.librarySourceId, c]));
    const live = new Set(sources.map((s) => s.id));

    for (const source of sources) {
      const copy = bySource.get(source.id) ?? null;
      const plan = planCopy(source, copy);
      try {
        if (plan.action === 'create') {
          if (await this.create(memberId, source)) counts.created++;
        } else if (plan.action === 'update' && copy) {
          await this.update(copy, source, plan.patch, plan.replaceImages, plan.snapshot);
          counts.updated++;
        }
      } catch (error) {
        counts.failed++;
        this.deps.logger.warn({ err: error, memberId, sourceProductId: source.id }, 'library copy failed');
      }
    }

    // The admin deleted the source: untouched copies go (soft delete, so the row stays a tombstone).
    for (const copy of copies) {
      if (live.has(copy.librarySourceId) || !removeWithSource(copy)) continue;
      if (await this.deps.repo.softDelete(memberId, copy.id)) counts.removed++;
    }
    return counts;
  }

  private async create(memberId: string, source: SourceRow): Promise<boolean> {
    const productId = newId();
    const images = await this.copyImages(memberId, productId, source.images);
    const record = {
      id: productId,
      userId: memberId,
      name: source.name,
      brand: source.brand,
      description: source.description,
      priceCents: source.priceCents,
      brandStyle: source.brandStyle ?? null,
      librarySourceId: source.id,
      librarySnapshot: freshLibrarySnapshot(source, images.map((i) => i.id)),
      images,
    };
    try {
      await this.deps.repo.create({ ...record, tiktokProductId: source.tiktokProductId });
      return true;
    } catch (error) {
      if (!isUniqueViolation(error)) {
        this.deleteObjects(images);
        throw error;
      }
      // Another run made this copy already, or the member has their own product with this TikTok id:
      // then the copy goes without it (the snapshot keeps the admin's id, so it stays the member's choice).
      if (await this.copyExists(memberId, source.id)) {
        this.deleteObjects(images);
        return false;
      }
      try {
        await this.deps.repo.create({ ...record, tiktokProductId: null });
        return true;
      } catch (retry) {
        this.deleteObjects(images);
        if (isUniqueViolation(retry)) return false;
        throw retry;
      }
    }
  }

  private async update(
    copy: LibraryCopy & { userId: string; images: ProductImageRecord[] },
    source: SourceRow,
    patch: Partial<LibraryValues>,
    replaceImages: boolean,
    snapshot: ReturnType<typeof freshLibrarySnapshot>,
  ): Promise<void> {
    let added: ProductImageRecord[] | null = null;
    if (replaceImages) {
      added = await this.copyImages(copy.userId, copy.id, source.images);
      snapshot.imageIds = added.map((i) => i.id);
    }
    const { brandStyle, ...fields } = patch;
    const changes = {
      ...fields,
      ...(brandStyle === undefined ? {} : { brandStyle: (brandStyle as object | null) ?? null }),
      librarySnapshot: snapshot,
    };
    const images = added ? { keep: [], add: added, remove: copy.images.map((i) => i.id) } : undefined;
    try {
      await this.deps.repo.update(copy.id, changes, images);
    } catch (error) {
      if (!isUniqueViolation(error) || changes.tiktokProductId === undefined) {
        if (added) this.deleteObjects(added);
        throw error;
      }
      // The member has their own product with that TikTok id: keep this copy's id as it is.
      const { tiktokProductId: _skip, ...rest } = changes;
      try {
        await this.deps.repo.update(copy.id, rest, images);
      } catch (retry) {
        if (added) this.deleteObjects(added);
        throw retry;
      }
    }
    if (added) this.deleteObjects(copy.images);
  }

  /** The member's own copies of photos: rows and objects are never shared between users. */
  private async copyImages(userId: string, productId: string, images: readonly ProductImageRecord[]): Promise<ProductImageRecord[]> {
    const copied: ProductImageRecord[] = [];
    try {
      for (const image of images) {
        const id = newId();
        const extension = image.storageKey.slice(image.storageKey.lastIndexOf('.') + 1) || 'jpg';
        const keys = productImageKeys(userId, productId, id, extension);
        const [original, thumb] = await Promise.all([this.deps.storage.getObject(image.storageKey), this.deps.storage.getObject(image.thumbKey)]);
        await this.deps.storage.putObject(keys.original, original, { contentType: image.contentType });
        await this.deps.storage.putObject(keys.thumb, thumb, { contentType: 'image/webp' });
        copied.push({ ...image, id, storageKey: keys.original, thumbKey: keys.thumb });
      }
    } catch (error) {
      this.deleteObjects(copied);
      throw error;
    }
    return copied;
  }

  private async sources(sourceUserId: string): Promise<SourceRow[]> {
    const rows = await this.deps.db.product.findMany({
      where: { userId: sourceUserId, deletedAt: null, images: { some: {} } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { ...VALUES_SELECT, images: { select: IMAGE_SELECT, orderBy: { position: 'asc' } } },
    });
    return rows.map((row) => ({ ...row, brandStyle: row.brandStyle ?? null, imageIds: row.images.map((i) => i.id) }));
  }

  private async copies(memberId: string) {
    const rows = await this.deps.db.product.findMany({
      where: { userId: memberId, librarySourceId: { not: null } },
      select: {
        ...VALUES_SELECT,
        userId: true,
        deletedAt: true,
        librarySourceId: true,
        librarySnapshot: true,
        images: { select: IMAGE_SELECT, orderBy: { position: 'asc' } },
      },
    });
    return rows.map((row) => ({
      ...row,
      librarySourceId: row.librarySourceId!,
      brandStyle: row.brandStyle ?? null,
      deleted: row.deletedAt !== null,
      imageIds: row.images.map((i) => i.id),
      snapshot: readLibrarySnapshot(row.librarySnapshot),
    }));
  }

  private async copyExists(memberId: string, sourceId: string): Promise<boolean> {
    return (await this.deps.db.product.count({ where: { userId: memberId, librarySourceId: sourceId } })) > 0;
  }

  private deleteObjects(images: Pick<ProductImageRecord, 'storageKey' | 'thumbKey'>[]): void {
    const keys = images.flatMap((image) => [image.storageKey, image.thumbKey]);
    if (keys.length === 0) return;
    void Promise.allSettled(keys.map((key) => this.deps.storage.deleteObject(key))).then((results) => {
      const failures = results.filter((r) => r.status === 'rejected').length;
      if (failures > 0) this.deps.logger.warn({ failures }, 'storage cleanup incomplete');
    });
    void this.deps.forgetUrls?.(keys).catch(() => undefined);
  }
}

/** Writes the (debounced) sync message: a burst of changes within a minute gives one job. */
export async function queueLibrarySync(db: DbClient, job: Extract<ProductsJob, { type: 'library-sync' }>, now: Date): Promise<void> {
  const minute = Math.floor(now.getTime() / 60_000);
  await db.$transaction((tx) =>
    writeOutbox(tx, [
      {
        topic: PRODUCTS_TOPIC,
        dedupeKey: `library-sync-${job.sourceUserId}-${job.memberId ?? 'all'}-${minute}`,
        payload: job,
        availableAt: new Date(now.getTime() + DEBOUNCE_MS),
      },
    ]),
  );
}

/**
 * custom-plans' listener: a new or re-assigned member gets the admin's library. Needs only the
 * database (no CustomPlanMembers), so the two modules' providers don't depend on each other.
 */
export class LibraryAssignmentListener implements CustomPlanListener {
  constructor(
    private readonly db: DbClient,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async onAssigned(userId: string, adminId: string): Promise<void> {
    if (userId === adminId) return;
    await queueLibrarySync(this.db, { type: 'library-sync', sourceUserId: adminId, memberId: userId }, this.now());
  }
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}
