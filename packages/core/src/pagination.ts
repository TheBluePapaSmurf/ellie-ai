/**
 * Cursor pagination (keyset): stable and O(1) per page regardless of depth, unlike OFFSET.
 * The cursor is opaque to clients: base64url of `{ createdAt, id }` of the last item.
 */
export interface CursorPage<T> {
  readonly items: T[];
  readonly nextCursor: string | null;
}

export interface CursorPosition {
  readonly createdAt: string;
  readonly id: string;
}

export const DEFAULT_PAGE_SIZE = 30;
export const MAX_PAGE_SIZE = 100;

export function clampPageSize(limit: number | undefined): number {
  if (!limit || !Number.isFinite(limit)) return DEFAULT_PAGE_SIZE;
  return Math.max(1, Math.min(MAX_PAGE_SIZE, Math.floor(limit)));
}

export function encodeCursor(position: CursorPosition): string {
  return Buffer.from(JSON.stringify(position), 'utf8').toString('base64url');
}

export function decodeCursor(cursor: string | null | undefined): CursorPosition | null {
  if (!cursor) return null;
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown;
    if (
      parsed &&
      typeof parsed === 'object' &&
      typeof (parsed as CursorPosition).createdAt === 'string' &&
      typeof (parsed as CursorPosition).id === 'string'
    ) {
      return parsed as CursorPosition;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Builds a page from `limit + 1` fetched rows: the extra row only signals that a next page exists.
 */
export function toCursorPage<T extends { id: string; createdAt: Date }>(
  rows: T[],
  limit: number,
): CursorPage<T> {
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  const last = items.at(-1);
  return {
    items,
    nextCursor:
      hasMore && last ? encodeCursor({ createdAt: last.createdAt.toISOString(), id: last.id }) : null,
  };
}
