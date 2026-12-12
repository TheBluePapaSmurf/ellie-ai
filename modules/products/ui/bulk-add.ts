/** Pure rules for the bulk Studio selection (products with an image count each). */

export interface ProductCount {
  productId: string;
  count: number;
}

/** The batch limits of the Studio using the picker (generation contracts). */
export interface PickerLimits {
  /** Most images (or posts) per product. */
  perProduct: number;
  /** Most images (or posts) in the whole batch. */
  total: number;
  /** Most products in one batch; none = only `total` limits it. */
  products?: number;
}

/** Images a freshly added product gets when there is room. */
export const DEFAULT_PRODUCT_COUNT = 10;

/**
 * Adds products to the selection without breaking the limits: products already chosen keep their
 * count, new ones share the room left (at most DEFAULT_PRODUCT_COUNT each, at least 1). Products
 * that don't fit anymore are skipped (and counted, so the UI can say so).
 */
export function planBulkAdd(
  current: readonly ProductCount[],
  productIds: readonly string[],
  limits: PickerLimits,
): { next: ProductCount[]; added: number; skipped: number } {
  const chosen = new Set(current.map((c) => c.productId));
  const fresh = [...new Set(productIds)].filter((id) => !chosen.has(id));
  const used = current.reduce((sum, c) => sum + c.count, 0);
  const imageRoom = Math.max(0, limits.total - used);
  const productRoom = Math.max(0, (limits.products ?? Infinity) - current.length);
  const fits = Math.min(fresh.length, imageRoom, productRoom);
  if (fits === 0) return { next: [...current], added: 0, skipped: fresh.length };
  const each = Math.max(1, Math.min(DEFAULT_PRODUCT_COUNT, limits.perProduct, Math.floor(imageRoom / fits)));
  return {
    next: [...current, ...fresh.slice(0, fits).map((productId) => ({ productId, count: each }))],
    added: fits,
    skipped: fresh.length - fits,
  };
}

/** Sets one product's count within its limits (per product, and what the rest of the batch leaves). */
export function setProductCount(current: readonly ProductCount[], productId: string, count: number, limits: PickerLimits): ProductCount[] {
  const others = current.reduce((sum, c) => sum + (c.productId === productId ? 0 : c.count), 0);
  const max = Math.max(1, Math.min(limits.perProduct, limits.total - others));
  return current.map((c) => (c.productId === productId ? { ...c, count: Math.min(max, Math.max(1, Math.round(count) || 1)) } : c));
}
