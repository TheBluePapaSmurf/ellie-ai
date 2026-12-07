import { describe, expect, it } from 'vitest';
import { ValidationError } from '@ellie/core';
import { assertOwnUpload, planImages, productImageKeys } from '../domain/image-plan';

const USER = '0190aaaa-0000-7000-8000-000000000001';
const up = (n: number) => ({ uploadKey: `uploads/${USER}/file-${n}` });
const A = '0190aaaa-0000-7000-8000-0000000000aa';
const B = '0190aaaa-0000-7000-8000-0000000000bb';

describe('planImages', () => {
  it('orders new uploads by request order', () => {
    expect(planImages([up(1), up(2)], [], USER)).toEqual({
      keep: [],
      add: [
        { uploadKey: up(1).uploadKey, position: 0 },
        { uploadKey: up(2).uploadKey, position: 1 },
      ],
      remove: [],
    });
  });

  it('keeps, reorders, adds and removes in one save', () => {
    const plan = planImages([{ id: B }, up(3)], [{ id: A }, { id: B }], USER);
    expect(plan.keep).toEqual([{ id: B, position: 0 }]);
    expect(plan.add).toEqual([{ uploadKey: up(3).uploadKey, position: 1 }]);
    expect(plan.remove).toEqual([A]);
  });

  it('enforces 1–9 photos, no duplicates, no foreign images', () => {
    expect(() => planImages([], [], USER)).toThrow(ValidationError);
    expect(planImages([1, 2, 3, 4, 5, 6, 7, 8, 9].map(up), [], USER).add).toHaveLength(9);
    expect(() => planImages([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(up), [], USER)).toThrow(/1–9/);
    expect(() => planImages([up(1), up(1)], [], USER)).toThrow(/twice/);
    expect(() => planImages([{ id: A }], [], USER)).toThrow(/Unknown photo/);
  });
});

describe('assertOwnUpload', () => {
  it('rejects uploads of other users and path tricks', () => {
    expect(() => assertOwnUpload(`uploads/${USER}/x`, USER)).not.toThrow();
    expect(() => assertOwnUpload('uploads/someone-else/x', USER)).toThrow();
    expect(() => assertOwnUpload(`uploads/${USER}/../other/x`, USER)).toThrow();
    expect(() => assertOwnUpload(`uploads/${USER}/`, USER)).toThrow();
  });
});

describe('productImageKeys', () => {
  it('builds deterministic, user-scoped keys', () => {
    expect(productImageKeys(USER, 'p1', 'i1', 'jpg')).toEqual({
      original: `users/${USER}/products/p1/i1.jpg`,
      thumb: `users/${USER}/products/p1/i1_512.webp`,
    });
  });
});
