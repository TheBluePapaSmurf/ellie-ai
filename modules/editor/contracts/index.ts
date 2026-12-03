import { z } from 'zod';

/**
 * Public contract of the editor. An edit is a small JSON document of text layers on top of the
 * ORIGINAL image; the server renders it into the version users see and download. Coordinates
 * are fractions of the image (0–1), so the same document works at every resolution.
 */

export const FONT_FAMILIES = {
  display: 'Bricolage Grotesque',
  sans: 'Instrument Sans',
} as const;
export type FontFamilyKey = keyof typeof FONT_FAMILIES;

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a colour like #FFFFFF');

export const TextLayer = z.object({
  id: z.string().min(1).max(40),
  text: z.string().trim().min(1, 'Text can’t be empty').max(120),
  /** was-price = the old price (crossed out); deal = an offer badge such as "1+1 GRATIS". */
  role: z.enum(['headline', 'price', 'was-price', 'deal', 'shipping', 'cta', 'custom']),
  /** Centre of the text box. */
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  /** Maximum box width as a fraction of the image width; text wraps within it. */
  width: z.number().min(0.1).max(1),
  font: z.enum(['display', 'sans']),
  weight: z.union([z.literal(400), z.literal(500), z.literal(600), z.literal(700), z.literal(800)]),
  /** Font size as a fraction of the image height. */
  size: z.number().min(0.015).max(0.2),
  color: hex,
  background: hex.nullable(),
  align: z.enum(['left', 'center', 'right']),
  /** Crossed out (old prices). */
  strike: z.boolean().optional(),
});
export type TextLayer = z.infer<typeof TextLayer>;

export const EditDocument = z.object({
  version: z.literal(1),
  layers: z.array(TextLayer).max(8, 'Use at most 8 text layers'),
});
export type EditDocument = z.infer<typeof EditDocument>;

export const SaveEditInput = z.object({ document: EditDocument });
export type SaveEditInput = z.infer<typeof SaveEditInput>;

export interface EditDto {
  assetId: string;
  width: number;
  height: number;
  /** 1024px preview of the ORIGINAL image (edits are always applied to the original). */
  baseImageUrl: string;
  document: EditDocument;
  edited: boolean;
}

/** Shared layout constants (renderer and browser editor must agree). */
export const TEXT_LAYOUT = {
  lineHeight: 1.15,
  /** Background padding in em. */
  padX: 0.45,
  padY: 0.22,
  /** Corner radius in em (pill shapes for short labels). */
  radius: 0.5,
  /** Strike-through thickness in em. */
  strike: 0.08,
} as const;

export const EDITOR_API = '/api/editor';

/** Port for the generation worker: apply the default text overlay after an "overlay" generation. */
/** House-style colours (same roles as prompt-engine BrandStyle.palette). */
export interface BrandPalette {
  primary: string;
  secondary: string;
  accent: string;
  text: string;
  background: string;
}

/** Texts for the default overlay, per role. */
export type OverlayContent = Partial<Record<'headline' | 'price' | 'wasPrice' | 'deal' | 'bundle' | 'shipping' | 'cta', string>>;

export interface OverlayApplier {
  applyTextOverlay(input: {
    userId: string;
    assetId: string;
    aspectRatio: string;
    /** Exact texts per role (price texts already resolved from the offer). */
    content: OverlayContent;
    /** The product's house-style colours; without them the typography presets decide. */
    palette?: BrandPalette;
  }): Promise<void>;
}

export const OVERLAY_APPLIER = Symbol('OVERLAY_APPLIER');
