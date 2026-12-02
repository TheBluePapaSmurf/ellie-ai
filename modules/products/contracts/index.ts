import { z } from 'zod';
import { BrandStyle } from '@ellie/mod-prompt-engine/contracts';

export { BrandStyle };

/** Public contract of the products module (browser + API + other modules such as generation). */

export const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const MIN_PRODUCT_IMAGES = 1;
export const MAX_PRODUCT_IMAGES = 4;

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

const name = z.string().trim().min(1, 'Enter a product name').max(120);
const brand = z.string().trim().min(1, 'Enter a brand').max(80);
const description = z
  .string()
  .trim()
  .max(2000, 'Keep the description under 2000 characters')
  .transform((v) => (v === '' ? null : v))
  .nullable();
const images = z
  .array(ImageRef)
  .min(MIN_PRODUCT_IMAGES, 'Add at least one photo')
  .max(MAX_PRODUCT_IMAGES, `Add at most ${MAX_PRODUCT_IMAGES} photos`);

export const CreateProductInput = z.object({ name, brand, description: description.optional(), images });
export type CreateProductInput = z.infer<typeof CreateProductInput>;

/** A house style saved by the user (always marked `edited`, so detection never overwrites it). */
export const BrandStyleInput = BrandStyle.omit({ source: true });
export type BrandStyleInput = z.infer<typeof BrandStyleInput>;

export const UpdateProductInput = z.object({
  name: name.optional(),
  brand: brand.optional(),
  description: description.optional(),
  images: images.optional(),
  /** null = clear it (Ellie detects it again next time). */
  brandStyle: BrandStyleInput.nullable().optional(),
});
export type UpdateProductInput = z.infer<typeof UpdateProductInput>;

export const ListProductsQuery = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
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
  /** The house style's colours (primary, secondary, accent, text, background), or null. */
  brandColors: string[] | null;
  updatedAt: string;
}

export interface ProductDetailDto {
  id: string;
  name: string;
  brand: string;
  description: string | null;
  images: ProductImageDto[];
  brandStyle: BrandStyle | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProductPageDto {
  items: ProductSummaryDto[];
  nextCursor: string | null;
}

export const PRODUCTS_API = '/api/products';

/** What the generation module needs from a product: reference photos in display order. */
export interface ProductForGeneration {
  id: string;
  name: string;
  brand: string;
  description: string | null;
  images: { id: string; storageKey: string; contentType: string }[];
  brandStyle: BrandStyle | null;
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

export const DetectBrandStyleInput = z.object({
  /** Replace a style the user edited (the UI asks first). */
  force: z.boolean().default(false),
});
export type DetectBrandStyleInput = z.infer<typeof DetectBrandStyleInput>;
