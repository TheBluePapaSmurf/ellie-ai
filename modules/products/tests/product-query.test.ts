import { describe, expect, it } from 'vitest';
import { ListProductsQuery, productFilterParams } from '../contracts';
import { MAX_SEARCH_TERMS, decodeProductCursor, encodeProductCursor, sameListName, searchTerms, toProductPage } from '../domain/product-query';

describe('searchTerms', () => {
  it('splits on any whitespace and drops empty and repeated words', () => {
    expect(searchTerms('  matcha   kiyomi\tTea tea ')).toEqual(['matcha', 'kiyomi', 'Tea']);
    expect(searchTerms('')).toEqual([]);
    expect(searchTerms(undefined)).toEqual([]);
  });

  it('uses at most a few words', () => {
    expect(searchTerms('a b c d e f g')).toHaveLength(MAX_SEARCH_TERMS);
  });
});

describe('product cursors', () => {
  it('round-trips a cursor of each sort', () => {
    const newest = encodeProductCursor({ s: 'newest', createdAt: '2026-12-12T10:00:00.000Z', id: 'p1' });
    expect(decodeProductCursor(newest, 'newest')).toEqual({ s: 'newest', createdAt: '2026-12-12T10:00:00.000Z', id: 'p1' });
    const name = encodeProductCursor({ s: 'name', name: 'Badjas', id: 'p2' });
    expect(decodeProductCursor(name, 'name')).toEqual({ s: 'name', name: 'Badjas', id: 'p2' });
  });

  it('starts from the top for a cursor of the other sort, a broken one or none', () => {
    const name = encodeProductCursor({ s: 'name', name: 'Badjas', id: 'p2' });
    expect(decodeProductCursor(name, 'newest')).toBeNull();
    expect(decodeProductCursor('not-base64-json', 'name')).toBeNull();
    expect(decodeProductCursor(encodeProductCursor({ s: 'newest', createdAt: 'yesterday', id: 'x' }), 'newest')).toBeNull();
    expect(decodeProductCursor(undefined, 'name')).toBeNull();
  });

  it('builds the next cursor from the last row only when there is more', () => {
    const rows = [1, 2, 3].map((n) => ({ id: `p${n}`, sortName: `n${n}`, createdAt: new Date(Date.UTC(2026, 11, n)) }));
    const page = toProductPage(rows, 2, 'name');
    expect(page.items.map((r) => r.id)).toEqual(['p1', 'p2']);
    expect(decodeProductCursor(page.nextCursor!, 'name')).toEqual({ s: 'name', name: 'n2', id: 'p2' });
    expect(toProductPage(rows, 3, 'newest').nextCursor).toBeNull();
  });
});

describe('list query + filters', () => {
  it('parses the query parameters the browser sends', () => {
    const listId = '0193b6a2-7c1e-7d2a-9f3e-123456789abc';
    const params = productFilterParams({ q: ' whisk ', favorite: true, brand: 'Kiyomi Tea', listId, sort: 'name' });
    expect(ListProductsQuery.parse(Object.fromEntries(params))).toEqual({ q: 'whisk', favorite: true, brand: 'Kiyomi Tea', listId, sort: 'name' });
  });

  it('leaves default and empty filters out', () => {
    expect(productFilterParams({ q: '  ', favorite: false, sort: 'newest' }).toString()).toBe('');
  });

  it('compares list names without case or surrounding spaces', () => {
    expect(sameListName('Sells well', ' sells WELL ')).toBe(true);
    expect(sameListName('Sells well', 'Sells')).toBe(false);
  });
});
