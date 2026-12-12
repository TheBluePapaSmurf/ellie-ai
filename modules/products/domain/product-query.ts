import type { ProductSort } from '../contracts';

/** Most search words used; more are ignored (they rarely narrow a personal library further). */
export const MAX_SEARCH_TERMS = 5;

/**
 * The words of a search, each matched on its own (every word must be found in the name, short
 * name, brand, short brand or TikTok id), so "matcha kiyomi" finds "Matcha Whisk Set" by Kiyomi Tea.
 */
export function searchTerms(q: string | undefined): string[] {
  if (!q) return [];
  const words = q.trim().split(/\s+/).filter((w) => w.length > 0);
  // Duplicates add nothing; case-insensitive matching makes "Tea tea" one word.
  const seen = new Set<string>();
  const unique = words.filter((w) => !seen.has(w.toLowerCase()) && seen.add(w.toLowerCase()));
  return unique.slice(0, MAX_SEARCH_TERMS);
}

/** Where a page ended, per sort: the cursor of one sort is useless for the other. */
export type ProductCursor =
  | { s: 'newest'; createdAt: string; id: string }
  /** `name` = the sort key (lower-case name). */
  | { s: 'name'; name: string; id: string };

export function encodeProductCursor(cursor: ProductCursor): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
}

/** The position to continue after, or null (start at the top) for a missing, broken or other-sort cursor. */
export function decodeProductCursor(raw: string | undefined, sort: ProductSort): ProductCursor | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || typeof parsed.id !== 'string' || parsed.s !== sort) return null;
    if (sort === 'newest' && typeof parsed.createdAt === 'string' && !Number.isNaN(Date.parse(parsed.createdAt))) {
      return { s: 'newest', createdAt: parsed.createdAt, id: parsed.id };
    }
    if (sort === 'name' && typeof parsed.name === 'string') return { s: 'name', name: parsed.name, id: parsed.id };
    return null;
  } catch {
    return null;
  }
}

/** Builds a page from `limit + 1` rows (the extra row only says there is more), with the cursor for its sort. */
export function toProductPage<T extends { id: string; sortName: string; createdAt: Date }>(
  rows: T[],
  limit: number,
  sort: ProductSort,
): { items: T[]; nextCursor: string | null } {
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  const last = items.at(-1);
  if (!hasMore || !last) return { items, nextCursor: null };
  const cursor: ProductCursor =
    sort === 'name' ? { s: 'name', name: last.sortName, id: last.id } : { s: 'newest', createdAt: last.createdAt.toISOString(), id: last.id };
  return { items, nextCursor: encodeProductCursor(cursor) };
}

/** Same list names differ only in case or surrounding spaces ("Sells well" = "sells well "). */
export function sameListName(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}
