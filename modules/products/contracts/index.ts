import { z } from 'zod';
import { BrandStyle, Offer, type ProductAudience, type ProductDetailsDraft } from '@ellie/mod-prompt-engine/contracts';
import { IMPORT_FIELDS, MAX_SHOWCASE_BATCH, type ShowcaseBatch } from './extension';

export * from './extension';

export { BrandStyle, Offer };

/** Public contract of the products module (browser + API + other modules such as generation). */

export const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const MIN_PRODUCT_IMAGES = 1;
/** TikTok Shop allows 9 main images; the shop import keeps all of them. */
export const MAX_PRODUCT_IMAGES = 9;
export const PRODUCT_NAME_MAX = 120;
export const PRODUCT_BRAND_MAX = 80;
export const PRODUCT_DESCRIPTION_MAX = 2000;

export const CreateUploadInput = z.object({
  contentType: z.enum(ALLOWED_IMAGE_TYPES, 'Use a JPG, PNG or WebP image'),
  sizeBytes: z.number().int().positive().max(MAX_IMAGE_BYTES, 'Images can be at most 10 MB'),
});
export type CreateUploadInput = z.infer<typeof CreateUploadInput>;

export const UploadTicket = z.object({
  uploadKey: z.string(),
  url: z.string(),
  method: z.enum(['PUT', 'POST']),
  headers: z.record(z.string(), z.string()),
  expiresAt: z.string(),
});
export type UploadTicket = z.infer<typeof UploadTicket>;

/** An image in a save request: an existing one (keep/reorder) or a fresh upload to attach. */
export const ImageRef = z.union([
  z.object({ id: z.uuid() }),
  z.object({ uploadKey: z.string().min(1).max(300) }),
]);
export type ImageRef = z.infer<typeof ImageRef>;

const name = z.string().trim().min(1, 'Enter a product name').max(PRODUCT_NAME_MAX);
const brand = z.string().trim().min(1, 'Enter a brand').max(PRODUCT_BRAND_MAX);
const description = z
  .string()
  .trim()
  .max(PRODUCT_DESCRIPTION_MAX, `Keep the description under ${PRODUCT_DESCRIPTION_MAX} characters`)
  .transform((v) => (v === '' ? null : v))
  .nullable();
/** Standard selling price in euro cents (the form converts "19,95" to 1995). null = no price. */
const priceCents = z
  .number()
  .int('Enter a price like 19,95')
  .refine((v) => !Number.isNaN(v), 'Enter a price like 19,95')
  .min(1, 'Enter a price above €0')
  .max(10_000_000, 'Enter a price below €100.000')
  .nullable();
/**
 * Reads a price typed by a person ("20", "19,95", "€ 19.95", "1.299,00") as euro cents.
 * Empty = null; anything else unreadable = NaN (the schema then reports it).
 */
export function parsePriceInput(value: string): number | null {
  const raw = value.replace(/[€\s]/g, '');
  if (raw === '') return null;
  // The last , or . followed by 1–2 digits is the decimal separator; other separators group thousands.
  const match = /^(\d{1,3}(?:[.,]\d{3})*|\d+)(?:[.,](\d{1,2}))?$/.exec(raw);
  if (!match) return Number.NaN;
  const euros = Number(match[1]!.replace(/[.,]/g, ''));
  const cents = match[2] ? Number(match[2].padEnd(2, '0')) : 0;
  return euros * 100 + cents;
}

/** Cents back to the form's notation ("19,95", "20"). */
export function priceInputValue(cents: number | null | undefined): string {
  if (!cents) return '';
  return cents % 100 === 0 ? String(cents / 100) : `${Math.floor(cents / 100)},${String(cents % 100).padStart(2, '0')}`;
}

/** TikTok Shop product id (the digits in the product link), or null. Pasting a whole link works too. */
export const TIKTOK_PRODUCT_ID = /^\d{6,25}$/;
const tiktokProductId = z
  .string()
  .trim()
  .transform((v) => (v === '' ? null : (/\/(?:product|pdp)\/(?:[^/?#]*\/)?(\d{6,25})/.exec(v)?.[1] ?? v)))
  .refine((v) => v === null || TIKTOK_PRODUCT_ID.test(v), 'Enter the TikTok Shop product ID (only digits)')
  .nullable();

/**
 * The product's standing offer (price action, bundle, free shipping), resolved only by `formatOffer`
 * against the standard price; the API refuses one that doesn't fit the price. null = no offer.
 */
const offer = Offer.nullable();

const images = z
  .array(ImageRef)
  .min(MIN_PRODUCT_IMAGES, 'Add at least one photo')
  .max(MAX_PRODUCT_IMAGES, `Add at most ${MAX_PRODUCT_IMAGES} photos`);

export const CreateProductInput = z.object({
  name,
  brand,
  description: description.optional(),
  priceCents: priceCents.optional(),
  tiktokProductId: tiktokProductId.optional(),
  offer: offer.optional(),
  images,
});
export type CreateProductInput = z.infer<typeof CreateProductInput>;

/** A house style saved by the user (always marked `edited`, so detection never overwrites it). */
export const BrandStyleInput = BrandStyle.omit({ source: true });
export type BrandStyleInput = z.infer<typeof BrandStyleInput>;

export const UpdateProductInput = z.object({
  name: name.optional(),
  brand: brand.optional(),
  description: description.optional(),
  priceCents: priceCents.optional(),
  tiktokProductId: tiktokProductId.optional(),
  /** null = no offer. A price change that the current offer no longer fits is refused. */
  offer: offer.optional(),
  images: images.optional(),
  /** null = clear it (Ellie detects it again next time). */
  brandStyle: BrandStyleInput.nullable().optional(),
  /** Favourites are in every Daily Drop. */
  favorite: z.boolean().optional(),
});
export type UpdateProductInput = z.infer<typeof UpdateProductInput>;

export const ListProductsQuery = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  /** Part of the name, short name, brand or TikTok product id (case-insensitive). */
  q: z.string().trim().max(100).optional(),
});
export type ListProductsQuery = z.infer<typeof ListProductsQuery>;

export interface ProductImageDto {
  id: string;
  position: number;
  width: number;
  height: number;
  thumbUrl: string;
  url: string;
}

export interface ProductSummaryDto {
  id: string;
  name: string;
  brand: string;
  imageCount: number;
  coverThumbUrl: string | null;
  /** Standard price in euro cents, or null. */
  priceCents: number | null;
  /** The house style's colours (primary, secondary, accent, text, background), or null. */
  brandColors: string[] | null;
  favorite: boolean;
  /** Created or last updated by the TikTok Shop import. */
  fromShop: boolean;
  updatedAt: string;
}

export interface ProductDetailDto {
  id: string;
  name: string;
  brand: string;
  description: string | null;
  /** Standard price in euro cents, or null. */
  priceCents: number | null;
  images: ProductImageDto[];
  brandStyle: BrandStyle | null;
  favorite: boolean;
  /** TikTok Shop product id, or null. */
  tiktokProductId: string | null;
  /** The product's standing offer, or null. */
  offer: Offer | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProductPageDto {
  items: ProductSummaryDto[];
  nextCursor: string | null;
}


/** What the generation module needs from a product: reference photos in display order. */
export interface ProductForGeneration {
  id: string;
  name: string;
  brand: string;
  description: string | null;
  /** Standard price in euro cents, or null. */
  priceCents: number | null;
  images: { id: string; storageKey: string; contentType: string }[];
  brandStyle: BrandStyle | null;
  /**
   * The product's standing offer, only while it fits `priceCents` (null otherwise). Lowest precedence:
   * a pinned or Studio deal replaces it. The reader always sets it; absent (test doubles) = no offer.
   */
  offer?: Offer | null;
  /** Who wears or uses the product (women | men | all); null = not known yet (ProductNames fills it). */
  audience?: ProductAudience | null;
  /** Visual description from the current photos (ProductLooks); null = none yet or outdated. */
  look: string | null;
}

/** Port for other modules (generation). Owner-scoped: returns null for someone else's product. */
export interface ProductReader {
  getForGeneration(userId: string, productId: string): Promise<ProductForGeneration | null>;
}

export const PRODUCT_READER = Symbol('PRODUCT_READER');

/**
 * Port for other modules: the product's house style, detected on first use. Best effort: when
 * detection isn't possible right now it answers null and the caller continues in a neutral style.
 */
export interface BrandStyleProvider {
  ensure(userId: string, productId: string): Promise<BrandStyle | null>;
}

export const BRAND_STYLE_PROVIDER = Symbol('BRAND_STYLE_PROVIDER');

/** A product Daily Drops can pick: live and with at least one photo. */
export interface CatalogProduct {
  id: string;
  /** Full name (also what TikTok's product search gets). */
  name: string;
  brand: string;
  /** What images and copy call it: the short name and real brand when named (see spokenProduct). */
  spokenName: string;
  spokenBrand: string;
  /** For writers: the description, or the full shop title when the product only has a short name. */
  description: string | null;
  favorite: boolean;
  priceCents: number | null;
  /** TikTok Shop product id, or null (posts are then scheduled without a product link). */
  tiktokProductId: string | null;
}

/** Port for other modules (daily): the user's whole pickable catalogue, oldest first. */
export interface ProductCatalog {
  listForDaily(userId: string): Promise<CatalogProduct[]>;
}

export const PRODUCT_CATALOG = Symbol('PRODUCT_CATALOG');

/**
 * Port for other modules (daily): gives products a short spoken name before images are made
 * (long shop titles read badly on an image). Best effort; never throws.
 */
export interface ProductNames {
  ensure(userId: string, productIds?: readonly string[]): Promise<void>;
}

export const PRODUCT_NAMES = Symbol('PRODUCT_NAMES');

/**
 * Port: writes the product look (a visual description from the photos, prompt-engine
 * ProductLookWriter) for products that have none or whose photos changed. Best effort: a product
 * without a look is generated with its photos as before.
 */
export interface ProductLooks {
  ensure(userId: string, productIds?: readonly string[]): Promise<void>;
}

export const PRODUCT_LOOKS = Symbol('PRODUCT_LOOKS');

/**
 * Name, brand and description as images and writers should see them: the short name and real
 * brand when the product has them, the full title then moves to the description when that's empty.
 */
export function spokenProduct(product: { name: string; brand: string; description: string | null; shortName: string | null; shortBrand: string | null }): {
  name: string;
  brand: string;
  description: string | null;
} {
  const name = product.shortName?.trim() || product.name;
  return {
    name,
    brand: product.shortBrand ?? product.brand,
    description: product.description ?? (name !== product.name ? product.name : null),
  };
}
// ---- Fill in from a shop page (TikTok Shop and other shops) ----

export const MAX_PAGE_TEXT = 10_000;
export const MAX_PAGE_SCREENSHOTS = 4;

/** True when the text holds nothing but links. */
export function onlyLinks(text: string): boolean {
  const withoutLinks = text.replace(/\b(?:https?:\/\/|www\.)\S+/gi, '').trim();
  return withoutLinks === '' && withoutLinks !== text.trim();
}

/** True when the text contains a TikTok link (share link or product page); the server checks it strictly. */
export function hasTikTokLink(text: string): boolean {
  return /\bhttps:\/\/(?:(?:www|vm|vt|m|shop)\.)?tiktok\.com\/\S+/i.test(text);
}

/**
 * Product details read from a shop page: a TikTok Shop link, text the seller copied and/or
 * screenshots (normal upload tickets). Nothing is stored; the answer pre-fills the product form.
 */
export const ReadProductDetailsInput = z
  .object({
    /** The TikTok Shop link field; a link inside `text` works too. */
    link: z
      .string()
      .trim()
      .max(2000)
      .refine((v) => v === '' || hasTikTokLink(v), 'Paste a TikTok Shop link, like https://vm.tiktok.com/…')
      .default(''),
    text: z.string().trim().max(MAX_PAGE_TEXT, 'Paste at most 10.000 characters').default(''),
    screenshots: z.array(z.string().min(1).max(300)).max(MAX_PAGE_SCREENSHOTS, `Add at most ${MAX_PAGE_SCREENSHOTS} screenshots`).default([]),
  })
  .refine((v) => v.link !== '' || v.text !== '' || v.screenshots.length > 0, { message: 'Paste a TikTok Shop link, the product text or a screenshot', path: ['link'] })
  .refine((v) => v.screenshots.length > 0 || hasTikTokLink(v.text) || !onlyLinks(v.text), {
    message: 'Only TikTok Shop links can be read. For other shops, copy the text from the product page or add screenshots.',
    path: ['text'],
  });
export type ReadProductDetailsInput = z.infer<typeof ReadProductDetailsInput>;

/** The listing's product photo, stored as a normal upload: the form adds it like a photo the seller picked. */
export interface LinkPhotoDto {
  uploadKey: string;
  /** Short-lived signed URL for the preview. */
  url: string;
  width: number;
  height: number;
}

/** Why a TikTok link gave no price: no shop connected, someone else's product, connect again, or TikTok didn't answer. */
export type ShopNotice = 'connect' | 'not-in-shop' | 'reconnect' | 'unavailable';

/** Read fields; null = not found (the form keeps what the seller typed). */
export interface ProductDetailsDraftDto extends ProductDetailsDraft {
  /** Product photos from the link, in the shop's order (all of them from a connected shop, else one). */
  photos: LinkPhotoDto[];
  /** shop = the seller's connected TikTok Shop (exact price, all photos); link = TikTok's link preview; page = text/screenshots only. */
  source: 'shop' | 'link' | 'page';
  shopNotice: ShopNotice | null;
  /** The TikTok Shop product id from the link, or null. */
  tiktokProductId: string | null;
}

export const DetectBrandStyleInput = z.object({
  /** Replace a style the user edited (the UI asks first). */
  force: z.boolean().default(false),
});
export type DetectBrandStyleInput = z.infer<typeof DetectBrandStyleInput>;

// ---- Import from the seller's own TikTok Shop ----

/** Outbox topic → the worker's products queue. */
export const PRODUCTS_TOPIC = 'products';
export type ProductsJob = { type: 'shop-import'; importId: string };

/** Settles one product's conflicts: the listed fields take the shop's value, the others stay as edited. */
export const ResolveImportConflictInput = z.object({
  productId: z.uuid(),
  useShop: z.array(z.enum(IMPORT_FIELDS)).max(IMPORT_FIELDS.length),
});
export type ResolveImportConflictInput = z.infer<typeof ResolveImportConflictInput>;

// ---- Showcase import (the extension reads the creator's showcase in TikTok Studio) ----

const ShowcaseProductInput = z.object({
  productId: z.string().regex(/^\d{5,25}$/, 'Not a TikTok product id'),
  title: z.string().trim().min(1).max(500),
  priceCents: z.number().int().min(0).max(100_000_000).nullable(),
  shopName: z.string().trim().max(200).nullable(),
  images: z
    .array(z.object({ uri: z.string().min(1).max(500), url: z.url().max(2000) }))
    .min(1)
    .max(MAX_PRODUCT_IMAGES),
});

export const ShowcaseBatchInput = z.object({
  syncId: z.uuid(),
  products: z.array(ShowcaseProductInput).max(MAX_SHOWCASE_BATCH),
  final: z.boolean(),
}) satisfies z.ZodType<ShowcaseBatch>;
export type ShowcaseBatchInput = z.infer<typeof ShowcaseBatchInput>;
