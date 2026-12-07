/** TikTok Shop import rules: field mapping and the merge that never overwrites seller edits. */
import { describe, expect, it } from 'vitest';
import {
  clampText,
  freshSnapshot,
  mergeShopProduct,
  readSnapshot,
  settleSnapshot,
  shopValues,
  unchangedSince,
  type CurrentProduct,
  type ShopValues,
} from '../domain/shop-import';

const shop = (overrides: Partial<ShopValues> = {}): ShopValues => ({
  name: 'Glow Serum 30ml',
  brand: 'Demo Skin',
  description: 'Vitamin C serum.',
  priceCents: 2495,
  imageHashes: ['h1', 'h2'],
  ...overrides,
});

/** A product exactly as the last import left it. */
const imported = (values = shop()) => {
  const current: CurrentProduct = { ...values, imageIds: ['i1', 'i2'] };
  return { current, snapshot: freshSnapshot(values, ['i1', 'i2'], '2026-12-01T00:00:00.000Z') };
};

describe('shopValues', () => {
  it('fits shop fields into the product form’s limits and falls back to the shop name for the brand', () => {
    const values = shopValues({ title: 'x '.repeat(100), brand: null, shopName: 'Lumi Store', description: '', regularPriceCents: null }, ['h']);
    expect(values.name.length).toBeLessThanOrEqual(120);
    expect(values.name.endsWith('…')).toBe(true);
    expect(values.brand).toBe('Lumi Store');
    expect(values.description).toBeNull();
    expect(values.priceCents).toBeNull();
    expect(shopValues({ title: ' A ', brand: ' ', shopName: '', description: 'd', regularPriceCents: 100 }, []).brand).toBe('TikTok Shop');
  });

  it('cuts long text at a word', () => {
    expect(clampText('alpha beta gamma delta', 18)).toBe('alpha beta gamma…');
    expect(clampText('ab supercalifragilistic', 12)).toBe('ab supercal…');
    expect(clampText('  short  ', 12)).toBe('short');
  });
});

describe('mergeShopProduct', () => {
  it('does nothing when neither side changed', () => {
    const { current, snapshot } = imported();
    const merge = mergeShopProduct(current, snapshot, shop(), '2026-12-02T00:00:00.000Z');
    expect(merge).toMatchObject({ patch: {}, replaceImages: false, conflicts: [] });
    expect(merge.snapshot.shopUpdatedAt).toBe('2026-12-02T00:00:00.000Z');
  });

  it('follows the shop for fields the seller didn’t touch, including the photos', () => {
    const { current, snapshot } = imported();
    const merge = mergeShopProduct(current, snapshot, shop({ priceCents: 1995, imageHashes: ['h1', 'h3'] }), null);
    expect(merge.patch).toEqual({ priceCents: 1995 });
    expect(merge.replaceImages).toBe(true);
    expect(merge.conflicts).toEqual([]);
    expect(merge.snapshot).toMatchObject({ priceCents: 1995, imageHashes: ['h1', 'h3'] });
  });

  it('keeps an edited field when the shop didn’t change it', () => {
    const { current, snapshot } = imported();
    const merge = mergeShopProduct({ ...current, name: 'My own name' }, snapshot, shop(), null);
    expect(merge).toMatchObject({ patch: {}, conflicts: [] });
  });

  it('reports a conflict when both sides changed a field, and leaves it alone', () => {
    const { current, snapshot } = imported();
    const merge = mergeShopProduct({ ...current, name: 'My own name', imageIds: ['i2', 'i1'] }, snapshot, shop({ name: 'Glow Serum 50ml', imageHashes: ['h9'] }), 'later');
    expect(merge.patch).toEqual({});
    expect(merge.replaceImages).toBe(false);
    expect(merge.conflicts).toEqual(['name', 'images']);
    // The snapshot keeps the old shop values (and change time), so the next import asks again.
    expect(merge.snapshot).toMatchObject({ name: 'Glow Serum 30ml', imageHashes: ['h1', 'h2'], shopUpdatedAt: '2026-12-01T00:00:00.000Z' });
  });

  it('is in sync without asking when the seller already typed the shop’s new value', () => {
    const { current, snapshot } = imported();
    const merge = mergeShopProduct({ ...current, brand: 'New Brand' }, snapshot, shop({ brand: 'New Brand' }), null);
    expect(merge).toMatchObject({ patch: {}, conflicts: [] });
    expect(merge.snapshot.brand).toBe('New Brand');
  });

  it('asks before changing a product that existed before the import, but fills empty fields', () => {
    const current: CurrentProduct = { name: 'Serum', brand: 'Demo Skin', description: null, priceCents: null, imageIds: ['x'] };
    const merge = mergeShopProduct(current, null, shop(), null);
    expect(merge.patch).toEqual({ description: 'Vitamin C serum.', priceCents: 2495 });
    expect(merge.conflicts).toEqual(['name', 'images']);
    expect(merge.snapshot).toEqual({ brand: 'Demo Skin', description: 'Vitamin C serum.', priceCents: 2495, shopUpdatedAt: null });
  });
});

describe('settleSnapshot', () => {
  it('moves the snapshot to the shop’s value for settled fields, taken or declined', () => {
    const { snapshot } = imported();
    const next = settleSnapshot(snapshot, shop({ name: 'New', imageHashes: ['h9'] }), ['name', 'images'], ['n1']);
    expect(next).toMatchObject({ name: 'New', imageHashes: ['h9'], imageIds: ['n1'] });
    // Afterwards the same shop values are no conflict anymore.
    const merge = mergeShopProduct({ ...shop(), name: 'Mine', imageIds: ['n1'] }, next, shop({ name: 'New', imageHashes: ['h9'] }), null);
    expect(merge.conflicts).toEqual([]);
  });
});

describe('snapshot storage', () => {
  it('reads stored JSON defensively', () => {
    expect(readSnapshot(null)).toBeNull();
    expect(readSnapshot([1])).toBeNull();
    expect(readSnapshot({ name: 'A', priceCents: 'x', imageHashes: ['a', 1], description: null })).toEqual({ name: 'A', description: null });
  });

  it('skips a product only when the shop’s change time is known and equal', () => {
    expect(unchangedSince({ shopUpdatedAt: 't1' }, 't1')).toBe(true);
    expect(unchangedSince({ shopUpdatedAt: 't1' }, 't2')).toBe(false);
    expect(unchangedSince({ shopUpdatedAt: null }, null)).toBe(false);
    expect(unchangedSince(null, 't1')).toBe(false);
  });
});
