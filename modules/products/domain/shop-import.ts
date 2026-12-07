import {
  PRODUCT_BRAND_MAX,
  PRODUCT_DESCRIPTION_MAX,
  PRODUCT_NAME_MAX,
  type ImportField,
} from '../contracts';

/**
 * Pure rules of the TikTok Shop import (no I/O): turning a shop product into Ellie's fields, and
 * merging it into an existing product without overwriting what the seller edited in Ellie.
 *
 * Edits are recognised through the snapshot: the values the import last took from the shop. A
 * field whose current value still equals its snapshot value was not touched in Ellie and follows
 * the shop; a touched field that the shop changed too is a conflict the seller settles.
 */

export type ScalarField = Exclude<ImportField, 'images'>;
export const SCALAR_FIELDS: readonly ScalarField[] = ['name', 'brand', 'description', 'priceCents'];

/** The shop's version of a product, in Ellie's terms. `imageHashes` = sha256 of each photo as downloaded. */
export interface ShopValues {
  name: string;
  brand: string;
  description: string | null;
  priceCents: number | null;
  imageHashes: string[];
}

/**
 * What the import last took from the shop. A missing field means "unknown" (the product existed
 * before it was imported, or the seller hasn't settled a conflict yet): it is never overwritten.
 */
export interface ShopSnapshot {
  name?: string;
  brand?: string;
  description?: string | null;
  priceCents?: number | null;
  /** The shop's photos last imported, and the product image ids they became. */
  imageHashes?: string[];
  imageIds?: string[];
  /** The shop's last change time; equal on the next import = nothing to fetch. */
  shopUpdatedAt?: string | null;
}

/** The product as it is now in Ellie. */
export interface CurrentProduct {
  name: string;
  brand: string;
  description: string | null;
  priceCents: number | null;
  imageIds: string[];
}

export interface MergeResult {
  /** Field values to write (only fields that change). */
  patch: Partial<Pick<CurrentProduct, ScalarField>>;
  /** Replace the photos with the shop's. */
  replaceImages: boolean;
  /** Fields the seller edited that the shop changed too. */
  conflicts: ImportField[];
  /** The snapshot to store; when `replaceImages`, the caller fills in the new `imageIds`. */
  snapshot: ShopSnapshot;
}

/** Brand fallback when the shop names none: the shop's own name, else a neutral word. */
const NO_BRAND = 'TikTok Shop';

export function shopValues(
  product: { title: string; brand: string | null; shopName: string; description: string | null; regularPriceCents: number | null },
  imageHashes: string[],
): ShopValues {
  return {
    name: clampText(product.title, PRODUCT_NAME_MAX) || 'TikTok Shop product',
    brand: clampText(product.brand ?? '', PRODUCT_BRAND_MAX) || clampText(product.shopName, PRODUCT_BRAND_MAX) || NO_BRAND,
    description: clampText(product.description ?? '', PRODUCT_DESCRIPTION_MAX) || null,
    priceCents: product.regularPriceCents,
    imageHashes,
  };
}

/** The snapshot of a product the import creates: every field came from the shop. */
export function freshSnapshot(incoming: ShopValues, imageIds: string[], shopUpdatedAt: string | null): ShopSnapshot {
  return { ...pick(incoming), imageHashes: incoming.imageHashes, imageIds, shopUpdatedAt };
}

/**
 * Merges the shop's values into an existing product, field by field:
 * - shop unchanged since the snapshot → nothing to do (the seller's value stays, edited or not);
 * - shop changed, seller didn't edit → take the shop's value;
 * - shop changed, seller edited, but to the same value → in sync, only the snapshot moves;
 * - shop changed and seller edited (or the snapshot doesn't know the field) → conflict.
 * A field that is empty in Ellie (no description or price yet) is filled without asking.
 */
export function mergeShopProduct(current: CurrentProduct, snapshot: ShopSnapshot | null, incoming: ShopValues, shopUpdatedAt: string | null): MergeResult {
  const base: ShopSnapshot = snapshot ?? {};
  const patch: MergeResult['patch'] = {};
  const conflicts: ImportField[] = [];
  const next: ShopSnapshot = { ...base };

  for (const field of SCALAR_FIELDS) {
    const now = current[field];
    const shop = incoming[field];
    const known = field in base;
    const last = base[field];
    if (known && same(shop, last)) continue;
    if (same(now, shop)) {
      setField(next, field, shop);
    } else if ((known && same(now, last)) || now === null) {
      setField(patch, field, shop);
      setField(next, field, shop);
    } else {
      conflicts.push(field);
    }
  }

  let replaceImages = false;
  const imagesKnown = base.imageHashes !== undefined && base.imageIds !== undefined;
  if (!imagesKnown || !sameList(incoming.imageHashes, base.imageHashes!)) {
    if (imagesKnown && sameList(current.imageIds, base.imageIds!)) {
      replaceImages = true;
      next.imageHashes = incoming.imageHashes;
    } else {
      conflicts.push('images');
    }
  }

  // With an open conflict the next import must look again, so the shop's change time stays old.
  next.shopUpdatedAt = conflicts.length > 0 ? (base.shopUpdatedAt ?? null) : shopUpdatedAt;
  return { patch, replaceImages, conflicts, snapshot: next };
}

/**
 * After the seller settled a conflict: the snapshot takes the shop's value for every settled field
 * (taken or declined), so the same shop change isn't asked again.
 */
export function settleSnapshot(snapshot: ShopSnapshot | null, incoming: ShopValues, fields: readonly ImportField[], imageIds: string[] | null): ShopSnapshot {
  const next: ShopSnapshot = { ...(snapshot ?? {}) };
  for (const field of fields) {
    if (field === 'images') {
      next.imageHashes = incoming.imageHashes;
      if (imageIds) next.imageIds = imageIds;
    } else {
      setField(next, field, incoming[field]);
    }
  }
  return next;
}

/** Reads a stored snapshot (JSON) defensively; anything unexpected = no snapshot. */
export function readSnapshot(value: unknown): ShopSnapshot | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  const snapshot: ShopSnapshot = {};
  if (typeof v.name === 'string') snapshot.name = v.name;
  if (typeof v.brand === 'string') snapshot.brand = v.brand;
  if ('description' in v && (typeof v.description === 'string' || v.description === null)) snapshot.description = v.description;
  if ('priceCents' in v && (typeof v.priceCents === 'number' || v.priceCents === null)) snapshot.priceCents = v.priceCents;
  if (isStringList(v.imageHashes)) snapshot.imageHashes = v.imageHashes;
  if (isStringList(v.imageIds)) snapshot.imageIds = v.imageIds;
  if (typeof v.shopUpdatedAt === 'string' || v.shopUpdatedAt === null) snapshot.shopUpdatedAt = v.shopUpdatedAt;
  return snapshot;
}

/** True when the shop says the product hasn't changed since the last import (and nothing is open). */
export function unchangedSince(snapshot: ShopSnapshot | null, shopUpdatedAt: string | null): boolean {
  return Boolean(shopUpdatedAt && snapshot?.shopUpdatedAt && snapshot.shopUpdatedAt === shopUpdatedAt);
}

/** Cuts at a word boundary when possible, with an ellipsis. */
export function clampText(value: string, max: number): string {
  const text = value.replace(/\s+/g, ' ').trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

function pick(values: ShopValues): Pick<ShopSnapshot, ScalarField> {
  return { name: values.name, brand: values.brand, description: values.description, priceCents: values.priceCents };
}

function setField(target: Partial<Record<ScalarField, unknown>>, field: ScalarField, value: unknown): void {
  target[field] = value;
}

function same(a: unknown, b: unknown): boolean {
  return a === b;
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, i) => value === b[i]);
}

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((v) => typeof v === 'string');
}
