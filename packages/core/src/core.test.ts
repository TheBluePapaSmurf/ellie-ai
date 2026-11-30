import { describe, expect, it } from 'vitest';
import {
  AppError,
  NotFoundError,
  clampPageSize,
  decodeCursor,
  encodeCursor,
  err,
  isUuid,
  newId,
  ok,
  toCursorPage,
  unwrap,
} from './index';

describe('newId (uuidv7)', () => {
  it('produces valid, unique, time-ordered ids', () => {
    const a = newId(1_700_000_000_000);
    const b = newId(1_700_000_000_001);
    expect(isUuid(a)).toBe(true);
    expect(a[14]).toBe('7');
    expect(a < b).toBe(true);
    expect(new Set(Array.from({ length: 1000 }, () => newId())).size).toBe(1000);
  });
});

describe('Result', () => {
  it('unwraps ok and throws on err', () => {
    expect(unwrap(ok(1))).toBe(1);
    expect(() => unwrap(err(new Error('boom')))).toThrow('boom');
  });
});

describe('AppError', () => {
  it('maps codes to status', () => {
    const e = new NotFoundError('Product', 'p1');
    expect(e).toBeInstanceOf(AppError);
    expect(e.status).toBe(404);
    expect(e.toJSON()).toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('cursor pagination', () => {
  it('round-trips cursors and rejects garbage', () => {
    const pos = { createdAt: '2026-01-01T00:00:00.000Z', id: 'x' };
    expect(decodeCursor(encodeCursor(pos))).toEqual(pos);
    expect(decodeCursor('not-a-cursor')).toBeNull();
  });

  it('uses the extra row only to detect a next page', () => {
    const rows = [1, 2, 3].map((n) => ({ id: `${n}`, createdAt: new Date(n * 1000) }));
    const page = toCursorPage(rows, 2);
    expect(page.items).toHaveLength(2);
    expect(page.nextCursor).not.toBeNull();
    expect(toCursorPage(rows, 3).nextCursor).toBeNull();
  });

  it('clamps page sizes', () => {
    expect(clampPageSize(undefined)).toBe(30);
    expect(clampPageSize(10_000)).toBe(100);
    expect(clampPageSize(0)).toBe(30);
  });
});
