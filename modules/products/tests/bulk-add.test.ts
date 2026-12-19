import { describe, expect, it } from 'vitest';
import { DEFAULT_PRODUCT_COUNT, planBulkAdd, setProductCount } from '../ui/bulk-add';

const images = { perProduct: 50, total: 200 };
const posts = { perProduct: 20, total: 50, products: 20 };

describe('planBulkAdd', () => {
  it('gives new products the default count when there is room and keeps chosen ones', () => {
    const { next, added, skipped } = planBulkAdd([{ productId: 'a', count: 3 }], ['a', 'b', 'c'], images);
    expect(next).toEqual([
      { productId: 'a', count: 3 },
      { productId: 'b', count: DEFAULT_PRODUCT_COUNT },
      { productId: 'c', count: DEFAULT_PRODUCT_COUNT },
    ]);
    expect({ added, skipped }).toEqual({ added: 2, skipped: 0 });
  });

  it('shares the room left over a whole list', () => {
    const ids = Array.from({ length: 30 }, (_, i) => `p${i}`);
    const { next, added } = planBulkAdd([], ids, images);
    expect(added).toBe(30);
    expect(next.every((c) => c.count === 6)).toBe(true);
    expect(next.reduce((s, c) => s + c.count, 0)).toBeLessThanOrEqual(images.total);
  });

  it('skips what no longer fits: total images and number of products', () => {
    const ids = Array.from({ length: 30 }, (_, i) => `p${i}`);
    expect(planBulkAdd([], ids, posts)).toMatchObject({ added: 20, skipped: 10 });
    expect(planBulkAdd([{ productId: 'x', count: 200 }], ['y'], images)).toMatchObject({ added: 0, skipped: 1 });
    const tight = planBulkAdd([{ productId: 'x', count: 197 }], ['a', 'b', 'c', 'd'], images);
    expect(tight).toMatchObject({ added: 3, skipped: 1 });
    expect(tight.next.slice(1).map((c) => c.count)).toEqual([1, 1, 1]);
  });

  it('never gives more than the per-product limit', () => {
    expect(planBulkAdd([], ['a'], { perProduct: 4, total: 50 }).next).toEqual([{ productId: 'a', count: 4 }]);
  });
});

describe('setProductCount', () => {
  it('keeps a count between 1 and what the batch still allows', () => {
    const current = [
      { productId: 'a', count: 10 },
      { productId: 'b', count: 30 },
    ];
    expect(setProductCount(current, 'a', 0, posts)[0]!.count).toBe(1);
    expect(setProductCount(current, 'a', 99, posts)[0]!.count).toBe(20);
    expect(setProductCount(current, 'b', 45, posts)[1]!.count).toBe(20);
    expect(setProductCount([{ productId: 'a', count: 1 }, { productId: 'b', count: 45 }], 'a', 9, posts)[0]!.count).toBe(5);
  });
});
