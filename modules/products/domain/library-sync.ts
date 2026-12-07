/**
 * Pure rules of the shared product library (no I/O). A custom-plan member gets a COPY of each
 * product of the admin who assigned their plan; the sync keeps copies up to date without touching
 * what the member changed.
 *
 * Member edits are recognised through the snapshot: the admin's values the last sync knew. A copy
 * field that still equals its snapshot value was not touched by the member and follows the admin;
 * a touched field stays the member's (no question asked: the member's library is theirs).
 */

export const LIBRARY_FIELDS = ['name', 'brand', 'description', 'priceCents', 'tiktokProductId', 'brandStyle'] as const;
export type LibraryField = (typeof LIBRARY_FIELDS)[number];

/** A product's synced values. `brandStyle` is raw JSON (compared by content). */
export interface LibraryValues {
  name: string;
  brand: string;
  description: string | null;
  priceCents: number | null;
  tiktokProductId: string | null;
  brandStyle: unknown;
}

/** The admin's product. */
export interface LibrarySource extends LibraryValues {
  id: string;
  /** Image ids in order (cover first). */
  imageIds: string[];
}

/** What the last sync knew: the admin's values, the admin's photos and the copy images they became. */
export interface LibrarySnapshot extends LibraryValues {
  sourceImageIds: string[];
  imageIds: string[];
}

/** The member's copy as it is now. */
export interface LibraryCopy extends LibraryValues {
  id: string;
  deleted: boolean;
  imageIds: string[];
  snapshot: LibrarySnapshot | null;
}

export type CopyPlan =
  /** No copy yet: copy the product with all its photos. */
  | { action: 'create' }
  /** The member deleted their copy: never bring it back. */
  | { action: 'skip' }
  | { action: 'unchanged' }
  /**
   * `patch`: fields to write; `replaceImages`: take the admin's photos; `snapshot`: to store (when
   * `replaceImages`, the caller fills in the new copy image ids).
   */
  | { action: 'update'; patch: Partial<LibraryValues>; replaceImages: boolean; snapshot: LibrarySnapshot };

export function planCopy(source: LibrarySource, copy: LibraryCopy | null): CopyPlan {
  if (!copy) return { action: 'create' };
  if (copy.deleted) return { action: 'skip' };
  const base = copy.snapshot;
  // A copy without a snapshot is broken: leave the member's product alone.
  if (!base) return { action: 'unchanged' };

  const patch: Partial<LibraryValues> = {};
  const next: LibrarySnapshot = { ...base };
  let moved = false;
  for (const field of LIBRARY_FIELDS) {
    if (same(source[field], base[field])) continue;
    // The admin changed it: an untouched copy field follows; a member edit stays theirs.
    if (same(copy[field], base[field])) setField(patch, field, source[field]);
    setField(next, field, source[field]);
    moved = true;
  }

  let replaceImages = false;
  if (!sameList(source.imageIds, base.sourceImageIds)) {
    replaceImages = sameList(copy.imageIds, base.imageIds);
    next.sourceImageIds = source.imageIds;
    moved = true;
  }

  if (!moved) return { action: 'unchanged' };
  return { action: 'update', patch, replaceImages, snapshot: next };
}

/** The admin deleted the source: the copy goes too, unless the member changed anything in it. */
export function removeWithSource(copy: LibraryCopy): boolean {
  if (copy.deleted || !copy.snapshot) return false;
  const base = copy.snapshot;
  return LIBRARY_FIELDS.every((field) => same(copy[field], base[field])) && sameList(copy.imageIds, base.imageIds);
}

/** The snapshot of a fresh copy: everything came from the admin. */
export function freshLibrarySnapshot(source: LibrarySource, copyImageIds: string[]): LibrarySnapshot {
  return { ...valuesOf(source), sourceImageIds: source.imageIds, imageIds: copyImageIds };
}

export function valuesOf(values: LibraryValues): LibraryValues {
  return {
    name: values.name,
    brand: values.brand,
    description: values.description,
    priceCents: values.priceCents,
    tiktokProductId: values.tiktokProductId,
    brandStyle: values.brandStyle ?? null,
  };
}

/** Reads a stored snapshot (JSON) defensively; anything unexpected = no snapshot. */
export function readLibrarySnapshot(value: unknown): LibrarySnapshot | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  const text = (x: unknown) => typeof x === 'string';
  const textOrNull = (x: unknown) => x === null || typeof x === 'string';
  if (!text(v.name) || !text(v.brand) || !textOrNull(v.description) || !textOrNull(v.tiktokProductId)) return null;
  if (!(v.priceCents === null || typeof v.priceCents === 'number')) return null;
  if (!isStringList(v.sourceImageIds) || !isStringList(v.imageIds)) return null;
  return {
    name: v.name as string,
    brand: v.brand as string,
    description: v.description as string | null,
    priceCents: v.priceCents as number | null,
    tiktokProductId: v.tiktokProductId as string | null,
    brandStyle: v.brandStyle ?? null,
    sourceImageIds: v.sourceImageIds,
    imageIds: v.imageIds,
  };
}

function setField(target: Partial<LibraryValues>, field: LibraryField, value: unknown): void {
  (target as Record<string, unknown>)[field] = value;
}

/** Equal by content: brand styles are JSON objects, and jsonb doesn't keep key order. */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || a === undefined || b === undefined) return (a ?? null) === (b ?? null);
  return typeof a === 'object' && typeof b === 'object' && stable(a) === stable(b);
}

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, i) => value === b[i]);
}

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((v) => typeof v === 'string');
}
