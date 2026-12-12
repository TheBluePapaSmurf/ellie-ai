import { z } from 'zod';
import { ChatLayer } from './chat';
import { ICON_PATHS } from './icons';

export * from './chat';

/**
 * Public contract of the editor. An edit is a small JSON document of text layers on top of the
 * ORIGINAL image; the server renders it into the version users see and download. Coordinates
 * are fractions of the image (0–1), so the same document works at every resolution.
 */

export const FONT_FAMILIES = {
  display: 'Bricolage Grotesque',
  sans: 'Instrument Sans',
  /** TikTok's own typeface (SIL OFL 1.1): the text on post slides, like creators' text in the app. */
  tiktok: 'TikTok Sans',
} as const;
export type FontFamilyKey = keyof typeof FONT_FAMILIES;

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a colour like #FFFFFF');

/** Icons and stickers: Lucide shapes as SVG paths in a 24×24 box (see contracts/icons.ts). */
export { ICON_PATHS };
export type IconName = keyof typeof ICON_PATHS;
export const ICON_NAMES = Object.keys(ICON_PATHS) as [IconName, ...IconName[]];
export const IconName = z.enum(ICON_NAMES);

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
  font: z.enum(['display', 'sans', 'tiktok']),
  weight: z.union([z.literal(400), z.literal(500), z.literal(600), z.literal(700), z.literal(800)]),
  /** Font size as a fraction of the image height. */
  size: z.number().min(0.015).max(0.2),
  color: hex,
  background: hex.nullable(),
  align: z.enum(['left', 'center', 'right']),
  /** Crossed out (old prices). */
  strike: z.boolean().optional(),
  /** Outline around the letters (colour); null or absent = none. */
  outline: hex.nullable().optional(),
  /** Outline thickness in em. */
  outlineWidth: z.number().min(0.02).max(0.3).optional(),
  /** Soft drop shadow. Absent = the old behaviour: a shadow only when there is no background. */
  shadow: z.boolean().optional(),
  /** An icon before or after the text, in the text colour, 1em tall. */
  icon: z.object({ name: IconName, position: z.enum(['before', 'after']) }).nullable().optional(),
});
export type TextLayer = z.infer<typeof TextLayer>;

/** A free-standing shape on the image (arrow, star, circle…). */
export const StickerLayer = z.object({
  id: z.string().min(1).max(40),
  shape: IconName,
  /** Centre, as fractions of the image. */
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  /** Size as a fraction of the image height. */
  size: z.number().min(0.03).max(0.6),
  /** Degrees, clockwise. */
  rotation: z.number().min(-180).max(180),
  color: hex,
  /** Filled shape instead of an outline drawing. */
  filled: z.boolean().optional(),
  shadow: z.boolean().optional(),
});
export type StickerLayer = z.infer<typeof StickerLayer>;

export const EditDocument = z.object({
  version: z.literal(1),
  layers: z.array(TextLayer).max(16, 'Use at most 16 text layers'),
  stickers: z.array(StickerLayer).max(12, 'Use at most 12 stickers').optional(),
  /**
   * At most one chat screenshot, drawn by code over the whole image (under stickers and text).
   * Shown read-only in the browser editor.
   */
  chat: ChatLayer.optional(),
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
  /** Default outline thickness in em. */
  outline: 0.16,
  /** Icon size and the gap between icon and text, in em. */
  icon: 1,
  iconGap: 0.3,
  /** Icon/sticker line width in the 24-unit icon box. */
  iconStroke: 2.25,
} as const;

/** Whether a document draws anything at all. */
export const hasContent = (document: EditDocument): boolean =>
  document.layers.length > 0 || (document.stickers?.length ?? 0) > 0 || Boolean(document.chat);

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
  /** A carousel slide's copy (overlay mode), laid out per slide role (domain/carousel-layers.ts). */
  applySlideOverlay(input: {
    userId: string;
    assetId: string;
    aspectRatio: string;
    content: SlideOverlayContent;
    palette?: BrandPalette;
  }): Promise<void>;
  /** A post-template slide's copy, laid out per layout (domain/post-layers.ts). */
  applyPostOverlay(input: { userId: string; assetId: string; aspectRatio: string; content: PostSlideContent; palette?: BrandPalette }): Promise<PostOverlayResult>;
}

/**
 * How much of the photo's faces and product the overlay text covers: per kind, the largest share
 * (0–1) of one measured box under text. Close-up insets count as the product. A product box larger
 * than `LARGE_FOCUS` of the image (clothing being worn, a product filling the frame) counts apart:
 * text may sit on part of it, as creators put text on a shirt under the chin.
 */
export interface TextCoverage {
  head: number;
  product: number;
  largeProduct: number;
}

/** A product box from this share of the image area on is "large" (see TextCoverage). */
export const LARGE_FOCUS = 0.3;
/** Text may cover up to this share of a large product box. */
export const LARGE_COVER_LIMIT = 0.25;

/** A face or the product counts as covered from this share on (an edge of a letter box is fine). */
export const COVER_LIMIT = 0.05;

/**
 * What a post overlay left on the photo: coverage (null = focus not measured), whether that is
 * more than allowed somewhere (`covered`), and texts left out to keep faces and the product free.
 */
export interface PostOverlayResult {
  coverage: TextCoverage | null;
  covered: boolean;
  dropped: number;
}

/**
 * Where Ellie sets a post slide's words (same names as prompt-engine `POST_LAYOUTS`, minus `chat`,
 * which is a whole chat screen: `ChatLayer`).
 */
export const POST_TEXT_LAYOUTS = [
  'caption-bottom',
  'caption-center',
  'caption-outline',
  'top-outline',
  'yellow-caps',
  'two-boards',
  'ad-benefits',
  'corner-label',
  'collage-labels',
] as const;
export type PostTextLayout = (typeof POST_TEXT_LAYOUTS)[number];

/** A post slide's copy for the editor (texts already final; the offer already resolved). */
export interface PostSlideContent {
  layout: PostTextLayout;
  texts: string[];
  /** Benefit icon per text (prompt-engine icon names, mapped by the editor), ad-benefits only. */
  icons?: string[];
  /** Call to action, drawn with arrows pointing down. */
  cta?: string;
  /** An arrow to the right ("swipe"). */
  swipeArrow: boolean;
  /** The corner label's offer texts. */
  offer?: OverlayContent;
  /** Parts of the photo text must not cover (as for carousel slides). */
  focus?: FocusBox[];
  /** Where the image was composed with room for the text (prompt-engine `PostTextSpot`): tried first. */
  spot?: PostTextSpot;
}

/** Same names as prompt-engine `POST_TEXT_SPOTS` (the editor doesn't depend on the prompt engine). */
export type PostTextSpot = 'top' | 'under-chin' | 'left' | 'right' | 'bottom';

/**
 * A carousel slide's copy, per slide role (same shape as prompt-engine `SlideOverlay`; the offer
 * texts are already resolved). Benefit icons are prompt-engine icon names, mapped by the editor.
 */
export type SlideOverlayContent = (
  | { role: 'problem'; headline: string; captions: string[] }
  | { role: 'solution'; headline: string; lines: string[] }
  | { role: 'conversion'; title: string; benefits: { label: string; icon: string }[]; claim: string; cta: string; offer: OverlayContent }
) & {
  /**
   * The parts of the photo text must not cover (head, product, close-up inset), measured after
   * generation, as fractions of the image. The copy goes around them. Absent = fixed zones.
   */
  focus?: FocusBox[];
};

/** A rectangle on the image, as fractions (0–1) of its width and height. */
export interface FocusBox {
  label?: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export const OVERLAY_APPLIER = Symbol('OVERLAY_APPLIER');
