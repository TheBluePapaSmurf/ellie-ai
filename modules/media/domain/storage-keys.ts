/** Every stored object of an asset: original, its thumbnails, and the edited version with its thumbnails. */
export function assetStorageKeys(asset: {
  storageKey: string;
  variants: unknown;
  displayKey: string | null;
  displayVariants: unknown;
}): string[] {
  const values = (variants: unknown) => (variants && typeof variants === 'object' ? Object.values(variants).filter((v): v is string => typeof v === 'string') : []);
  return [...new Set([asset.storageKey, ...values(asset.variants), ...(asset.displayKey ? [asset.displayKey] : []), ...values(asset.displayVariants)])];
}
