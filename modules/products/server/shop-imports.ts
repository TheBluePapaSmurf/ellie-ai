import { ConflictError, NotFoundError, newId } from '@ellie/core';
import { Prisma, type DbClient } from '@ellie/db';
import { writeOutbox } from '@ellie/queue';
import {
  PRODUCTS_TOPIC,
  type ImportConflictDto,
  type ImportSource,
  type ProductsJob,
  type ResolveImportConflictInput,
  type ShopImportDto,
  type ShopImportProblem,
} from '../contracts';
import type { ShopProductSync } from './shop-product-sync';

/** A queued/running import that hasn't moved for this long is considered dead (worker lost it). */
export const STALE_IMPORT_MS = 30 * 60_000;
/** Conflicts kept per import (the UI lists them; more would only be noise). */
export const MAX_IMPORT_CONFLICTS = 200;

const ACTIVE = ['queued', 'running'];

const IMPORT_SELECT = {
  id: true,
  userId: true,
  source: true,
  status: true,
  pageToken: true,
  created: true,
  updated: true,
  unchanged: true,
  failed: true,
  conflicts: true,
  attempts: true,
  error: true,
  createdAt: true,
  updatedAt: true,
  finishedAt: true,
} as const;

export type ImportRow = Prisma.ProductImportGetPayload<{ select: typeof IMPORT_SELECT }>;

/** Persistence of import runs (product_imports) and their outbox messages. */
export class ShopImportStore {
  constructor(
    private readonly db: DbClient,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /**
   * Queues a new import: the row and its outbox message in ONE transaction. A dead (stale) run is
   * closed first; a live one is refused (409) — the unique index guarantees one active per user.
   */
  async start(userId: string, source: ImportSource = 'shop'): Promise<ImportRow> {
    const id = newId();
    try {
      return await this.db.$transaction(async (tx) => {
        await tx.productImport.updateMany({
          where: { userId, status: { in: ACTIVE }, updatedAt: { lt: new Date(this.now().getTime() - STALE_IMPORT_MS) } },
          data: { status: 'failed', error: 'stale', finishedAt: this.now() },
        });
        const row = await tx.productImport.create({ data: { id, userId, status: 'queued', source }, select: IMPORT_SELECT });
        await writeOutbox(tx, [this.message(id, 0)]);
        return row;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictError('A product import is already running. Try again when it’s done.');
      }
      throw error;
    }
  }

  find(importId: string): Promise<ImportRow | null> {
    return this.db.productImport.findUnique({ where: { id: importId }, select: IMPORT_SELECT });
  }

  latest(userId: string): Promise<ImportRow | null> {
    return this.db.productImport.findFirst({ where: { userId }, orderBy: { createdAt: 'desc' }, select: IMPORT_SELECT });
  }

  owned(userId: string, importId: string): Promise<ImportRow | null> {
    return this.db.productImport.findFirst({ where: { id: importId, userId }, select: IMPORT_SELECT });
  }

  /** queued → running; false when the run was closed meanwhile (stale) or is finished. */
  async claim(importId: string): Promise<boolean> {
    const { count } = await this.db.productImport.updateMany({ where: { id: importId, status: { in: ACTIVE } }, data: { status: 'running' } });
    return count > 0;
  }

  /** Counts one product; false when the run was closed meanwhile (stop working on it). */
  async count(importId: string, kind: 'created' | 'updated' | 'unchanged' | 'failed', conflicts: ImportConflictDto[] | null): Promise<boolean> {
    const { count } = await this.db.productImport.updateMany({
      where: { id: importId, status: 'running' },
      data: { [kind]: { increment: 1 }, ...(conflicts ? { conflicts: conflicts as unknown as Prisma.InputJsonValue } : {}) },
    });
    return count > 0;
  }

  /** After a page: where to continue; no next page = done. A finished page resets the outage counter. */
  async pageDone(importId: string, nextPageToken: string | null): Promise<void> {
    await this.db.productImport.updateMany({
      where: { id: importId, status: 'running' },
      data: nextPageToken ? { pageToken: nextPageToken, attempts: 0 } : { pageToken: null, attempts: 0, status: 'done', finishedAt: this.now() },
    });
  }

  async fail(importId: string, problem: ShopImportProblem): Promise<void> {
    await this.db.productImport.updateMany({ where: { id: importId, status: { in: ACTIVE } }, data: { status: 'failed', error: problem, finishedAt: this.now() } });
  }

  /** TikTok had an outage: try again later through the outbox (the database stays the source of truth). */
  async retryLater(importId: string, attempt: number, delayMs: number): Promise<void> {
    await this.db.$transaction(async (tx) => {
      const { count } = await tx.productImport.updateMany({ where: { id: importId, status: 'running' }, data: { attempts: attempt } });
      if (count > 0) await writeOutbox(tx, [{ ...this.message(importId, attempt), availableAt: new Date(this.now().getTime() + delayMs) }]);
    });
  }

  async setConflicts(importId: string, conflicts: ImportConflictDto[]): Promise<void> {
    await this.db.productImport.update({ where: { id: importId }, data: { conflicts: conflicts as unknown as Prisma.InputJsonValue } });
  }

  private message(importId: string, attempt: number) {
    const payload: ProductsJob = { type: 'shop-import', importId };
    return { topic: PRODUCTS_TOPIC, dedupeKey: `product-import-${importId}-${attempt}`, payload };
  }
}

/** Request side (API): start, show and settle imports. */
export class ShopImports {
  constructor(
    private readonly store: ShopImportStore,
    /** Per source: settling a conflict re-reads the product where it came from. */
    private readonly syncs: Record<ImportSource, ShopProductSync>,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async start(userId: string): Promise<ShopImportDto> {
    return toImportDto(await this.store.start(userId), this.now());
  }

  async latest(userId: string): Promise<ShopImportDto | null> {
    const row = await this.store.latest(userId);
    return row ? toImportDto(row, this.now()) : null;
  }

  /** Applies the seller's choice for one product's conflicts and takes it off the list. */
  async resolve(userId: string, importId: string, input: ResolveImportConflictInput): Promise<ShopImportDto> {
    const row = await this.store.owned(userId, importId);
    if (!row) throw new NotFoundError('Import', importId);
    const conflicts = readConflicts(row.conflicts);
    const conflict = conflicts.find((c) => c.productId === input.productId);
    if (!conflict) throw new NotFoundError('Conflict', input.productId);

    await this.syncs[sourceOf(row)].settle(userId, input.productId, conflict.fields.map((f) => f.field), input.useShop);
    const rest = conflicts.filter((c) => c.productId !== input.productId);
    await this.store.setConflicts(importId, rest);
    return toImportDto({ ...row, conflicts: rest as unknown as Prisma.JsonValue }, this.now());
  }
}

export function sourceOf(row: Pick<ImportRow, 'source'>): ImportSource {
  return row.source === 'showcase' ? 'showcase' : 'shop';
}

export function readConflicts(value: Prisma.JsonValue): ImportConflictDto[] {
  return Array.isArray(value) ? (value as unknown as ImportConflictDto[]) : [];
}

/** Adds a product's conflicts (replacing an earlier entry for it, e.g. after a redelivered page). */
export function withConflict(list: ImportConflictDto[], conflict: ImportConflictDto): ImportConflictDto[] {
  const rest = list.filter((c) => c.productId !== conflict.productId);
  return rest.length >= MAX_IMPORT_CONFLICTS ? rest : [...rest, conflict];
}

export function toImportDto(row: ImportRow, now: Date): ShopImportDto {
  const stale = ACTIVE.includes(row.status) && now.getTime() - row.updatedAt.getTime() > STALE_IMPORT_MS;
  return {
    id: row.id,
    source: sourceOf(row),
    status: stale ? 'failed' : (row.status as ShopImportDto['status']),
    created: row.created,
    updated: row.updated,
    unchanged: row.unchanged,
    failed: row.failed,
    conflicts: readConflicts(row.conflicts),
    error: stale ? 'stale' : ((row.error as ShopImportProblem | null) ?? null),
    createdAt: row.createdAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
  };
}
