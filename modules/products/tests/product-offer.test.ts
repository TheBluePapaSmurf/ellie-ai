import { describe, expect, it } from 'vitest';
import type { Offer } from '@ellie/mod-prompt-engine/contracts';
import { CreateProductInput, UpdateProductInput } from '../contracts';
import { ValidationError } from '@ellie/core';
import type { Logger } from '@ellie/observability';
import type { CachedUrlSigner, StoragePort } from '@ellie/storage';
import { ProductsService } from '../api/products.service';
import { offerProblem, readOffer, usableOffer } from '../domain/offer';
import type { ProductFieldChanges, ProductRecord, ProductRepository } from '../domain/ports';

const sale = (salePriceCents: number): Offer => ({ price: { kind: 'sale', salePriceCents } });
const standard: Offer = { price: { kind: 'standard' } };
const percent: Offer = { price: { kind: 'percent', percent: 25 } };
const shippingOnly: Offer = { price: { kind: 'none' }, freeShipping: true };

describe('offerProblem (product offer vs standard price)', () => {
  it('accepts no offer, with or without a price', () => {
    expect(offerProblem(null, null)).toBeNull();
    expect(offerProblem(null, 1995)).toBeNull();
  });

  it('accepts a sale price below the standard price', () => {
    expect(offerProblem(sale(1495), 1995)).toBeNull();
  });

  it('refuses a sale price at or above the standard price', () => {
    expect(offerProblem(sale(1995), 1995)).toMatch(/lower than the standard price/);
    expect(offerProblem(sale(2495), 1995)).toMatch(/lower than the standard price/);
  });

  it('refuses "standard price" without a standard price (e.g. the price was cleared)', () => {
    expect(offerProblem(standard, 1995)).toBeNull();
    expect(offerProblem(standard, null)).toMatch(/standard price/);
  });

  it('accepts deals that need no price: a discount badge, a bundle, free shipping, a sale price alone', () => {
    expect(offerProblem(percent, null)).toBeNull();
    expect(offerProblem(shippingOnly, null)).toBeNull();
    expect(offerProblem({ price: { kind: 'none' }, bundle: { buy: 1, free: 1 } }, null)).toBeNull();
    expect(offerProblem(sale(1495), null)).toBeNull();
  });
});

describe('readOffer / usableOffer', () => {
  it('reads a stored offer and drops unknown or broken JSON', () => {
    expect(readOffer(sale(1495))).toEqual(sale(1495));
    expect(readOffer(null)).toBeNull();
    expect(readOffer({ price: { kind: 'free-text', text: 'Black Friday' } })).toBeNull();
    // An offer without anything in it isn't one.
    expect(readOffer({ price: { kind: 'none' } })).toBeNull();
  });

  it('only hands out an offer that still fits the current price (a shop import may have changed it)', () => {
    expect(usableOffer(sale(1495), 1995)).toEqual(sale(1495));
    expect(usableOffer(sale(1495), 1295)).toBeNull();
    expect(usableOffer(standard, null)).toBeNull();
  });
});

describe('product inputs', () => {
  const base = { name: 'Serum', brand: 'Lumi', images: [{ uploadKey: 'uploads/u/1' }] };

  it('takes an offer, null (none) or nothing (left as it is)', () => {
    expect(CreateProductInput.parse({ ...base, offer: percent }).offer).toEqual(percent);
    expect(CreateProductInput.parse({ ...base, offer: null }).offer).toBeNull();
    expect(UpdateProductInput.parse({}).offer).toBeUndefined();
    expect(UpdateProductInput.parse({ offer: null }).offer).toBeNull();
  });

  it('refuses free-text deals and empty offers', () => {
    expect(UpdateProductInput.safeParse({ offer: { price: { kind: 'text', text: '50% off today only' } } }).success).toBe(false);
    expect(UpdateProductInput.safeParse({ offer: { price: { kind: 'none' } } }).success).toBe(false);
  });
});

describe('ProductsService.update keeps offer and price consistent', () => {
  const record = (fields: { priceCents: number | null; offer: unknown }): ProductRecord => ({
    id: 'p1', userId: 'u1', name: 'Serum', brand: 'Lumi', description: null, brandStyle: null, favorite: false,
    tiktokProductId: null, shortName: null, shortBrand: null, audience: null, look: null, lookSource: null, shopSnapshot: null, importedAt: null,
    createdAt: new Date(0), updatedAt: new Date(0), images: [], ...fields,
  });

  function service(current: ProductRecord) {
    const updates: ProductFieldChanges[] = [];
    const repo = {
      findOwned: async () => current,
      update: async (_id: string, fields: ProductFieldChanges) => {
        updates.push(fields);
        const set = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
        return { ...current, ...set } as ProductRecord;
      },
    } as unknown as ProductRepository;
    const urls = { urlsFor: async (keys: string[]) => keys } as unknown as CachedUrlSigner;
    return { svc: new ProductsService(repo, {} as StoragePort, urls, {} as Logger), updates };
  }

  it('refuses clearing the price while the offer needs it, and saves nothing', async () => {
    const { svc, updates } = service(record({ priceCents: 1995, offer: standard }));
    await expect(svc.update('u1', 'p1', { priceCents: null })).rejects.toBeInstanceOf(ValidationError);
    expect(updates).toEqual([]);
  });

  it('refuses a new sale price that is not lower than the saved price', async () => {
    const { svc } = service(record({ priceCents: 1995, offer: null }));
    await expect(svc.update('u1', 'p1', { offer: sale(2495) })).rejects.toThrow(/lower than the standard price/);
  });

  it('accepts clearing price and offer together, and a price change the offer still fits', async () => {
    const a = service(record({ priceCents: 1995, offer: standard }));
    await expect(a.svc.update('u1', 'p1', { priceCents: null, offer: null })).resolves.toMatchObject({ priceCents: null, offer: null });
    const b = service(record({ priceCents: 1995, offer: sale(1495) }));
    await expect(b.svc.update('u1', 'p1', { priceCents: 2495 })).resolves.toMatchObject({ offer: sale(1495) });
  });
});
