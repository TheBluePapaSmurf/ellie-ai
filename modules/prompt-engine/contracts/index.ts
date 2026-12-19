import { z } from 'zod';
import type { ModelSpec, ReferenceRole } from '@ellie/mod-models/contracts';
import type { AvatarAttributeValues, PresetCategory, PromptPreset } from '@ellie/mod-prompt-library/contracts';
import type { ScenePresetKeys, TemplateConfig } from '@ellie/mod-templates/contracts';

/** Bump on any change that alters prompt output; recorded with every generation. */
export const ENGINE_VERSION = '1.31.0';

export const TextMode = z.enum(['none', 'in-model', 'overlay']);
export type TextMode = z.infer<typeof TextMode>;

/** Character limits of the Studio text fields (room for a problem-question headline and a full CTA). */
export const TEXT_LIMITS = { headline: 60, cta: 40 } as const;

export const TextContent = z.object({
  headline: z.string().trim().max(TEXT_LIMITS.headline).optional(),
  price: z.string().trim().max(12).optional(),
  cta: z.string().trim().max(TEXT_LIMITS.cta).optional(),
});
export type TextContent = z.infer<typeof TextContent>;

/** Languages on-image copy can be written in (carousel copy, deal wording). */
export const CarouselLanguage = z.enum(['nl', 'en', 'de', 'fr']);
export type CarouselLanguage = z.infer<typeof CarouselLanguage>;

/** Every call to action Ellie writes ends with this line (captions, the carousel's button). */
export const CART_CTA: Record<CarouselLanguage, string> = {
  nl: 'Nu verkrijgbaar via het winkelmandje',
  en: 'Now available via the shopping cart',
  de: 'Jetzt erhältlich über den Warenkorb',
  fr: 'Disponible maintenant via le panier',
};

/** True when `text` already ends with the cart line (case, emoji and closing punctuation ignored). */
export function endsWithCartCta(text: string, language: CarouselLanguage): boolean {
  const norm = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return norm(text).endsWith(norm(CART_CTA[language]));
}

/** The caption with the cart line as its last sentence (added when the writer left it out). */
export function withCartCta(caption: string, language: CarouselLanguage): string {
  const text = caption.trim();
  return endsWithCartCta(text, language) ? text : `${text}

${CART_CTA[language]} 🛒`;
}

// ---- Price and offers ----

/**
 * What the image says about the price. A price action plus, optionally, a bundle deal and free
 * shipping, so two promotions can be combined ("-20% + 1+1 GRATIS", sale price + "2+1 GRATIS").
 * Amounts come from the product's standard price (`ProductSnapshot.priceCents`), except a sale
 * price, which is entered per generation.
 * - price none: no price text (only the deal / free shipping).
 * - price standard: the standard price.
 * - price sale: a new (lower) price; the standard price is shown crossed out.
 * - price percent: "-25%"; with a standard price also the discounted and crossed-out price.
 * - bundle: "1+1 GRATIS" (buy N, get M free).
 * - freeShipping: "GRATIS VERZENDING".
 */
export const OfferPrice = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('none') }),
  z.object({ kind: z.literal('standard') }),
  z.object({ kind: z.literal('sale'), salePriceCents: z.number().int().min(1, 'Enter the sale price').max(10_000_000) }),
  z.object({ kind: z.literal('percent'), percent: z.number().int().min(5, 'Use 5% or more').max(90, 'Use 90% or less') }),
]);
export type OfferPrice = z.infer<typeof OfferPrice>;
export type OfferPriceKind = OfferPrice['kind'];

export const OfferBundle = z.object({ buy: z.number().int().min(1).max(9), free: z.number().int().min(1).max(9) });
export type OfferBundle = z.infer<typeof OfferBundle>;

export const Offer = z
  .object({
    price: OfferPrice,
    bundle: OfferBundle.optional(),
    freeShipping: z.boolean().optional(),
  })
  .refine((o) => o.price.kind !== 'none' || Boolean(o.bundle) || o.freeShipping === true, {
    message: 'Choose a price, a bundle deal or free shipping',
    path: ['price'],
  });
export type Offer = z.infer<typeof Offer>;

/** The texts an offer puts on the image. */
export interface OfferText {
  /** The price to pay (standard, sale or discounted). */
  price?: string;
  /** The old price, shown crossed out. */
  wasPrice?: string;
  /** Discount badge: "-25%". */
  deal?: string;
  /** Bundle badge: "1+1 GRATIS". */
  bundle?: string;
  /** "GRATIS VERZENDING". */
  shipping?: string;
}

export type OfferResult = { ok: true; text: OfferText } | { ok: false; reason: 'needs-price' | 'sale-not-lower' };

const FREE_WORD: Record<CarouselLanguage, (buy: number, free: number) => string> = {
  nl: (b, f) => `${b}+${f} GRATIS`,
  en: (b, f) => `BUY ${b} GET ${f} FREE`,
  de: (b, f) => `${b}+${f} GRATIS`,
  fr: (b, f) => `${b}+${f} OFFERT${f > 1 ? 'S' : ''}`,
};

const FREE_SHIPPING: Record<CarouselLanguage, string> = {
  nl: 'GRATIS VERZENDING',
  en: 'FREE SHIPPING',
  de: 'GRATIS VERSAND',
  fr: 'LIVRAISON OFFERTE',
};

/** "€20", "€19,95" (en: "€19.95"): short, the way prices appear in social ads. */
export function formatPrice(cents: number, language: CarouselLanguage): string {
  const euros = Math.floor(cents / 100);
  const rest = cents % 100;
  const whole = euros.toLocaleString(language === 'en' ? 'en-GB' : `${language}-${language === 'nl' ? 'NL' : language.toUpperCase()}`);
  if (rest === 0) return `€${whole}`;
  return `€${whole}${language === 'en' ? '.' : ','}${String(rest).padStart(2, '0')}`;
}

/** Turns an offer and the product's standard price into the texts on the image (pure; also used by the Studio preview). */
export function formatOffer(offer: Offer, standardPriceCents: number | null, language: CarouselLanguage): OfferResult {
  const priced = formatOfferPrice(offer.price, standardPriceCents, language);
  if (!priced.ok) return priced;
  return {
    ok: true,
    text: {
      ...priced.text,
      ...(offer.bundle ? { bundle: FREE_WORD[language](offer.bundle.buy, offer.bundle.free) } : {}),
      ...(offer.freeShipping ? { shipping: FREE_SHIPPING[language] } : {}),
    },
  };
}

function formatOfferPrice(price: OfferPrice, standardPriceCents: number | null, language: CarouselLanguage): OfferResult {
  const fmt = (cents: number) => formatPrice(cents, language);
  switch (price.kind) {
    case 'none':
      return { ok: true, text: {} };
    case 'standard':
      return standardPriceCents ? { ok: true, text: { price: fmt(standardPriceCents) } } : { ok: false, reason: 'needs-price' };
    case 'sale':
      if (standardPriceCents && price.salePriceCents >= standardPriceCents) return { ok: false, reason: 'sale-not-lower' };
      return { ok: true, text: { price: fmt(price.salePriceCents), ...(standardPriceCents ? { wasPrice: fmt(standardPriceCents) } : {}) } };
    case 'percent': {
      const deal = `-${price.percent}%`;
      if (!standardPriceCents) return { ok: true, text: { deal } };
      const discounted = Math.round((standardPriceCents * (100 - price.percent)) / 100);
      return { ok: true, text: { deal, price: fmt(discounted), wasPrice: fmt(standardPriceCents) } };
    }
  }
}

export const OFFER_ERRORS: Record<Exclude<OfferResult, { ok: true }>['reason'], string> = {
  'needs-price': 'Set a standard price on the product first',
  'sale-not-lower': 'The sale price must be lower than the standard price',
};

export const TextSettings = z
  .object({
    mode: TextMode,
    content: TextContent.optional(),
    /** Price or deal on the image; null/absent = no price text. */
    offer: Offer.nullable().optional(),
    /** Language of generated wording such as "1+1 GRATIS" (default Dutch). */
    language: CarouselLanguage.optional(),
  })
  .refine(
    (t) => t.mode === 'none' || Boolean(t.content?.headline || t.content?.price || t.content?.cta || t.offer),
    { message: 'Add a headline, price or call to action, or choose “No text”', path: ['content'] },
  )
  .refine((t) => !(t.mode === 'none' && t.offer), {
    message: 'Choose how the text appears on the image to show a price or deal',
    path: ['mode'],
  });
export type TextSettings = z.infer<typeof TextSettings>;

/** Avatar attribute groups are defined once, by the prompt library. */
export type { AvatarGroup as AvatarAttributeGroup } from '@ellie/mod-prompt-library/contracts';

// ---- Brand house style ----

const hexColor = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, 'Use a colour like #1A2B3C')
  .transform((v) => v.toUpperCase());

/**
 * A product's house style: the brand's colours, type and graphic look. Detected from the product
 * photos and editable by the user; applied to all text and graphics Ellie puts on an image.
 */
export const BrandStyle = z.object({
  palette: z.object({
    /** The colour people associate with the brand (packaging, logo). */
    primary: hexColor,
    secondary: hexColor,
    /** For highlights: buttons, badges, price. */
    accent: hexColor,
    /** Text colour; always readable on `background`. */
    text: hexColor,
    /** Calm base for cards and panels. */
    background: hexColor,
  }),
  typography: z.object({
    headline: z.string().trim().min(3).max(80),
    body: z.string().trim().min(3).max(80),
  }),
  graphicStyle: z.string().trim().min(3).max(200),
  mood: z.string().trim().min(3).max(120),
  source: z.enum(['detected', 'edited']),
});
export type BrandStyle = z.infer<typeof BrandStyle>;

export interface BrandStyleInput {
  product: Pick<ProductSnapshot, 'name' | 'brand' | 'description'>;
  /** Dominant colours measured from the product photos, most common first. */
  measuredColors: { hex: string; share: number }[];
}

/** Port: writes the house-style request for a text model and validates the answer (server-side only). */
export interface BrandStyleAnalyst {
  request(input: BrandStyleInput): PlannerRequest;
  /** Validates, and repairs unreadable text/background combinations. */
  parse(output: unknown): BrandStyle;
}

export const BRAND_STYLE_ANALYST = Symbol('BRAND_STYLE_ANALYST');

// ---- Product details from a shop page (pasted text / screenshots) ----

/**
 * Product fields read from a shop page the seller pasted or screenshotted (e.g. TikTok Shop).
 * Every field may be missing; the seller checks them in the product form before saving.
 */
export const ProductDetailsDraft = z.object({
  name: z.string().nullable(),
  brand: z.string().nullable(),
  description: z.string().nullable(),
  /** Regular selling price in euro cents; null when unknown or not in euros. */
  priceCents: z.number().int().nullable(),
});
export type ProductDetailsDraft = z.infer<typeof ProductDetailsDraft>;

export interface ProductDetailsInput {
  /** What the seller pasted (untrusted page text); empty when they only sent screenshots or a link. */
  text: string;
  /** Number of screenshots attached to the request (sent first). */
  screenshots: number;
  /** Listing title from a shop link's preview (untrusted), when the seller pasted a link. */
  listingTitle?: string | null;
  /** Number of product photos from that listing attached after the screenshots (0 or 1). */
  listingPhotos?: number;
  /** The listing's description from the seller's connected shop (plain text, untrusted). */
  listingDescription?: string | null;
  /** The brand the seller's shop lists for the product. */
  listingBrand?: string | null;
}

/** Port: writes the "read this shop page" request for a text model and cleans its answer (server-side only). */
export interface ProductDetailsReader {
  readonly version: string;
  request(input: ProductDetailsInput): PlannerRequest;
  /** Trims overlong fields and drops unusable values; throws only on a malformed answer. */
  parse(output: unknown): ProductDetailsDraft;
}

export const PRODUCT_DETAILS_READER = Symbol('PRODUCT_DETAILS_READER');

// ---- Short product names (what images and copy call a product) ----

/** A short name fits a heading on an image and reads like speech. */
export const SHORT_NAME_MAX = 40;

export interface ProductNamingInput {
  products: {
    /** Caller's id; the answer is keyed by it. */
    ref: string;
    /** The full (often keyword-stuffed, cut-off) shop title. */
    title: string;
    /** What the shop listed as brand (often the shop's name). */
    brand: string;
  }[];
}

export interface ProductNaming {
  /** "Ontharingsset", "Wintermuts met gezichtsmasker": how a shopper says it, ≤ SHORT_NAME_MAX. */
  name: string;
  /** The real brand as written on the product, or '' when there is none (a shop name is not a brand). */
  brand: string;
  /** Who the product is for: worn/used by women, by men, or by anyone. */
  audience: ProductAudience;
}

/** Port: writes the "shorten these product titles" request and cleans the answer (server-side only). */
export interface ProductNamer {
  readonly version: string;
  request(input: ProductNamingInput): PlannerRequest;
  /** Names per ref; refs the model skipped or botched are left out. */
  parse(output: unknown, refs: readonly string[]): Map<string, ProductNaming>;
}

export const PRODUCT_NAMER = Symbol('PRODUCT_NAMER');

/** Longest product look description kept (characters). */
export const PRODUCT_LOOK_MAX = 900;

/** Photos (cover first) a product look is written from; the look is redone when these change. */
export const PRODUCT_LOOK_PHOTOS = 6;

export interface ProductLookInput {
  /** Short spoken name and brand when the product has them. */
  name: string;
  brand: string;
  /** Seller's text (data, may be keyword-stuffed). */
  description: string | null;
  /** Number of photos sent with the request (cover first). */
  photoCount: number;
}

/**
 * Port: writes the request that turns a product's photos into one fixed visual description (shape,
 * colours, materials, label text) and cleans the answer. With it, generation sends ONE product photo
 * plus this text instead of up to 4 photos (input image tokens are the largest part of the cost).
 */
export interface ProductLookWriter {
  readonly version: string;
  request(input: ProductLookInput): PlannerRequest;
  /** The cleaned description; throws ValidationError on an unusable answer. */
  parse(output: unknown): string;
}

export const PRODUCT_LOOK_WRITER = Symbol('PRODUCT_LOOK_WRITER');

export interface ProductSnapshot {
  name: string;
  brand: string;
  description: string | null;
  /** Standard price in euro cents (for price text and offers); null = not set. */
  priceCents?: number | null;
  /** The product's house style; null = Ellie's neutral look. */
  brandStyle?: BrandStyle | null;
  /**
   * Visual description written from the product's photos (ProductLookWriter). When set, only the
   * cover goes along as product reference and this text carries the rest; null = up to 4 photos.
   */
  look?: string | null;
  /** Ordered: the cover first. */
  referenceImageIds: string[];
}

export interface AvatarSnapshot {
  name: string;
  /** Avatar preset keys per attribute group (from the prompt library "avatars" category). */
  attributes: AvatarAttributeValues;
  /** Portrait used as identity reference, when the model supports it. */
  referenceImageId: string | null;
  /** fictional (described, AI face) or self (the user, from their own photos). Absent = fictional. */
  kind?: 'fictional' | 'self';
  /** Self avatars: the user's own photos (main photo first), used as identity references. */
  identityPhotoIds?: string[];
  /** Self avatars: extra description in the user's words. */
  notes?: string | null;
}

export interface PromptInput {
  template: TemplateConfig;
  model: ModelSpec;
  /** Null only for the avatar portrait (no product in the image). */
  product: ProductSnapshot | null;
  avatar?: AvatarSnapshot | null;
  aspectRatio: string;
  quality: string;
  platform?: 'tiktok' | 'instagram';
  text: TextSettings;
  /** The user's own description of the image (Studio prompt box). Guides the scene; never overrides product fidelity. */
  brief?: string;
  /** Scene choices the user made explicitly; these are never varied. */
  overrides?: ScenePresetKeys;
  /**
   * A user's own template (templates contracts `custom.ts`): their master prompt replaces Ellie's
   * subject description. Placeholders ({product}, {name}, {brand}, {description}, {person}) are
   * filled per product; `negative` is added to the things to avoid. `safeArea: false` leaves the
   * platform's interface zones out of the prompt.
   */
  custom?: {
    positive: string;
    negative: string;
    safeArea?: boolean;
    /**
     * Daily Drops (user decision 2026-12-19): the user's prompt and nothing of Ellie's. Placeholders
     * are still filled and the product (and avatar) photos still go along as references, but no
     * product/fidelity lines, linked scene presets, safe area, text or standard negatives, slide
     * header or "The product in this image is …" are added. Only the content rules stay.
     */
    promptOnly?: boolean;
    /** Carousel templates: this slide's own prompt (`positive` is then what every slide shares). */
    slide?: { index: number; count: number; prompt: string };
  };
  /**
   * Carousel slides: which slide this is, the (user-approved) plan, an optional price offer (shown
   * on the last slide) and who sets the copy: the image model ("in-model", default) or Ellie's
   * editor afterwards ("overlay": the image keeps calm space and gets no text).
   */
  slide?: { role: CarouselRole; plan: CarouselPlan; offer?: Offer; textMode?: SlideTextMode };
  /**
   * WhatsApp-style chat screenshots: the (user-approved) conversation and an optional price offer
   * for the product card. The image model draws the whole screen, copy included.
   */
  chat?: { script: ChatScript; offer?: Offer };
  /**
   * Post templates: the post's plan, the code's choice, which slide this is (0-based = item
   * index), the post's language, an optional offer, the placeholder for slide 1's image (chained
   * slides; replaced when slide 1 is done) and a seed for small random picks (chat name, theme).
   */
  post?: {
    plan: PostPlan;
    choice: PostChoice;
    index: number;
    language: CarouselLanguage;
    offer?: Offer;
    slideOneRef?: string;
    seed: string;
    /** The season on the day the job was made (`seasonFor`); absent = none. */
    season?: PostSeason;
  };
  /** Position in a batch (0 = first). Same seed + index ⇒ same prompt. */
  variation?: { index: number; seed: string };
}

export interface PromptReference {
  role: ReferenceRole;
  imageId: string;
}

/** Everything needed to call a provider AND to reproduce or audit the prompt later. */
export interface PromptSpec {
  /** Final provider-formatted prompt (negatives already phrased inline where the model needs it). */
  positive: string;
  /** The raw negative list, for providers with a separate field and for auditing. */
  negative: string;
  references: PromptReference[];
  params: { aspectRatio: string; quality: string } & Record<string, unknown>;
  engineVersion: string;
  templateId: string;
  templateVersion: string;
  /** Scene presets actually used (after defaults, overrides and variation). */
  scene: ScenePresetKeys;
  /** Scene categories left to the model ("Automatic" with no template default). */
  autoScene?: string[];
  /** `category/key` → version of every preset that contributed. */
  presetVersions: Record<string, number>;
  /** Names of the layers that contributed, in order. */
  layerTrace: string[];
  /** The house-style palette used (only when the product has one); overlay text reuses it. */
  brandPalette?: BrandStyle['palette'];
  /** "overlay" text mode: the exact texts Ellie's editor places on the image (offer already resolved). */
  overlayText?: OverlayText;
  /** Carousel slide in "overlay" text mode: the slide's copy, laid out by Ellie's editor after generation. */
  slideOverlay?: SlideOverlay;
  /** Post-template slide: everything Ellie's editor sets on it (the image itself is text-free). */
  postOverlay?: PostOverlay;
  /** Post-template chat slide: drawn entirely by Ellie's editor, no image model call. */
  rendered?: 'chat';
}

/**
 * Where a post slide's text goes, chosen BEFORE the image is made (domain/post-text-spot.ts): the
 * image prompt composes the photo with that part calm and empty, and the editor tries it first.
 * As TikTok creators shoot it: headroom above a product or head (`top`), plain clothing under the
 * chin of a close selfie (`under-chin`), an empty half beside a person (`left`/`right`), or a calm
 * floor or table in the lower part (`bottom`).
 */
export const POST_TEXT_SPOTS = ['top', 'under-chin', 'left', 'right', 'bottom'] as const;
export type PostTextSpot = (typeof POST_TEXT_SPOTS)[number];

/** What Ellie's editor sets on a post slide (texts, icons, call to action, arrows, offer label, chat screen). */
export interface PostOverlay {
  templateId: PostTemplateId;
  layout: PostLayout;
  texts: string[];
  icons?: BenefitIcon[];
  /** Short call to action; drawn with arrows pointing down. */
  cta?: string;
  swipeArrow: boolean;
  /** The resolved offer (corner label), only where the layout shows it. */
  offer?: OverlayText;
  /** Where the image keeps room for the text (absent: layouts with fixed places, and posts made before 1.25.0). */
  spot?: PostTextSpot;
  language: CarouselLanguage;
  /** Chat slides: the screen Ellie draws. */
  chat?: { messages: PostChatMessage[]; contactName: string; theme: 'light' | 'dark'; time: string; battery: number };
}

/** Texts per overlay role (headline, price, crossed-out old price, discount and bundle badges, free shipping, call to action). */
export type OverlayText = Partial<Record<'headline' | 'price' | 'wasPrice' | 'deal' | 'bundle' | 'shipping' | 'cta', string>>;

/** Who sets a carousel slide's copy: the image model, or Ellie's editor on top of a text-free image. */
export const SlideTextMode = z.enum(['in-model', 'overlay']);
export type SlideTextMode = z.infer<typeof SlideTextMode>;

/** A slide's copy for the editor (structure per role; the offer is already resolved, conversion slide only). */
export type SlideOverlay = (
  | { role: 'problem'; headline: string; captions: string[] }
  | { role: 'solution'; headline: string; lines: string[] }
  | { role: 'conversion'; title: string; benefits: { label: string; icon: BenefitIcon }[]; claim: string; cta: string; offer: OverlayText }
);

export type { PresetCategory };

// ---- Revisions ("Adjust" a finished image) ----

export const MAX_REVISION_INSTRUCTION = 500;

/** regenerate = the same prompt again; adjust = edit the finished image with an instruction. */
export type RevisionInput =
  | { mode: 'regenerate' }
  | { mode: 'adjust'; instruction: string; /** Reference id of the image being adjusted. */ sourceImageId: string };

/** Port: builds a provider-ready prompt. Implemented by the Prompt Engine (server-side only). */
export interface PromptBuilder {
  build(input: PromptInput, presets: readonly PromptPreset[]): PromptSpec;
  /** A new spec for adjusting or regenerating the image that `source` made. */
  revise(source: PromptSpec, revision: RevisionInput, model: Pick<ModelSpec, 'displayName' | 'capabilities' | 'referenceRoles' | 'maxReferenceImages'>): PromptSpec;
}

export const PROMPT_BUILDER = Symbol('PROMPT_BUILDER');

// ---- Carousels ----

/** The three slides of a product carousel, in order. */
export const CAROUSEL_ROLES = ['problem', 'solution', 'conversion'] as const;
export type CarouselRole = (typeof CAROUSEL_ROLES)[number];

/** Simple line icons the image model draws next to a benefit. */
export const BenefitIcon = z.enum(['thermometer', 'stretch', 'ruler', 'sparkle', 'heart', 'shield', 'leaf', 'bolt', 'clock', 'droplet', 'sun', 'star', 'check', 'gift', 'truck', 'tag']);
export type BenefitIcon = z.infer<typeof BenefitIcon>;

const copy = (max: number) => z.string().trim().min(1, 'Fill this in').max(max, `Keep it under ${max} characters`);
const sceneText = z.string().trim().min(10, 'Describe the scene').max(500);

/**
 * The story of a product carousel, written by the planner and editable by the user before any
 * image is made. Text limits keep the copy short enough to read on a phone.
 */
export const CarouselPlan = z.object({
  language: CarouselLanguage,
  /** The one person shown on every slide (age, look, hair, clothing). */
  persona: z.string().trim().min(10).max(300),
  problem: z.object({
    scene: sceneText,
    headline: copy(40),
    captions: z.array(copy(70)).min(1).max(2),
  }),
  solution: z.object({
    scene: sceneText,
    headline: copy(40),
    lines: z.array(copy(80)).min(1).max(2),
    /** The close-up inset that shows how the product works (e.g. the fleece on the inside). */
    detail: z.string().trim().min(5).max(200),
  }),
  conversion: z.object({
    scene: sceneText,
    title: copy(30),
    benefits: z.array(z.object({ label: copy(30), icon: BenefitIcon })).min(3).max(5),
    claim: copy(36),
    /** Always the cart line (`CART_CTA`); the planner and editor don't choose it. */
    cta: copy(36),
  }),
});
export type CarouselPlan = z.infer<typeof CarouselPlan>;

export interface CarouselPlanInput {
  product: Pick<ProductSnapshot, 'name' | 'brand' | 'description' | 'brandStyle'>;
  language: CarouselLanguage;
  /** Optional direction from the Studio prompt box (occasion, audience…). */
  direction?: string;
  /** Description of the saved avatar, when one is used: the persona must match it. */
  avatar?: string | null;
  /** The price offer the last slide will show (exact texts), so the copy can lean on it. */
  offer?: OfferText | null;
}

/** A provider-neutral request for a text model with a JSON answer. */
export interface PlannerRequest {
  system: string;
  prompt: string;
  responseSchema: Record<string, unknown>;
}

/** Port: writes the planner request and turns the model's answer into a valid plan (server-side only). */
export interface CarouselPlanner {
  readonly version: string;
  /** `feedback`: review notes on a previous draft, for one rewrite. */
  request(input: CarouselPlanInput, feedback?: readonly string[]): PlannerRequest;
  /** Repairs harmless overflows (too long, too many) and validates; throws on anything else. */
  parse(output: unknown, language: CarouselLanguage): CarouselPlan;
  /** Copy-quality notes on a valid plan (empty = fine). They drive one rewrite and never block a plan. */
  review(plan: CarouselPlan, input: CarouselPlanInput): string[];
}

export const CAROUSEL_PLANNER = Symbol('CAROUSEL_PLANNER');

// ---- Post copy (Daily Drops: caption + hashtags per post) ----

export const MAX_CAPTION_LENGTH = 600;
/** Hashtags per post: three broad, popular ones (TikTok only recognises a few; specific ones reach nobody). */
export const MAX_HASHTAGS = 3;

export const PostCopy = z.object({
  caption: z.string().trim().min(1).max(MAX_CAPTION_LENGTH),
  /** Short headline for ON the image (≤ TEXT_LIMITS.headline); absent when the model gave none usable. */
  headline: z.string().trim().min(1).max(TEXT_LIMITS.headline).optional(),
  /** Normalised: "#word", no spaces, unique. */
  hashtags: z.array(z.string()).max(MAX_HASHTAGS),
});
export type PostCopy = z.infer<typeof PostCopy>;

export interface PostCopyInput {
  language: CarouselLanguage;
  posts: {
    /** Caller's id for the post; the answer is keyed by it. */
    ref: string;
    product: { name: string; brand: string; description: string | null };
    /** Template the image was made with (decides tone and length). */
    templateId: string;
    /** Exact price/deal texts when the post shows an offer. */
    offer: OfferText | null;
    /** The seller's own direction for this post's caption (their template's), followed where it doesn't break the rules. */
    direction?: string;
  }[];
}

/** Port: writes captions and hashtags for a batch of posts (server-side only). */
export interface PostCopywriter {
  readonly version: string;
  request(input: PostCopyInput): PlannerRequest;
  /** Copy per ref; posts the model skipped or botched are left out (the caller shows no caption). Every caption ends with `CART_CTA`. */
  parse(output: unknown, refs: readonly string[], language: CarouselLanguage): Map<string, PostCopy>;
}

export const POST_COPYWRITER = Symbol('POST_COPYWRITER');
// ---- Chat conversations (WhatsApp-style screenshots) ----

/** Who sends a message: the friend (left, white bubbles) or "me", the one who found the deal (right, green). */
export const ChatSender = z.enum(['friend', 'me']);
export type ChatSender = z.infer<typeof ChatSender>;

export const ChatMessage = z.object({
  from: ChatSender,
  /** Short, natural chat text; one emoji at most. */
  text: copy(110),
});
export type ChatMessage = z.infer<typeof ChatMessage>;

/** Words the chat app itself shows, in the conversation's language (screenshot prompt and Studio preview). */
export const CHAT_UI_WORDS: Record<CarouselLanguage, { today: string; online: string; message: string }> = {
  nl: { today: 'Vandaag', online: 'online', message: 'Bericht' },
  en: { today: 'Today', online: 'online', message: 'Message' },
  de: { today: 'Heute', online: 'online', message: 'Nachricht' },
  fr: { today: "Aujourd'hui", online: 'en ligne', message: 'Message' },
};

/** Limits that keep the whole conversation readable on one phone screen. */
export const CHAT_LIMITS = { before: { min: 2, max: 5 }, after: { min: 1, max: 3 } } as const;

/**
 * A chat between two friends that sells the product without sounding like an ad: the friend
 * notices something and is jealous or curious, "me" explains the deal and sends the product
 * card, the friend can't believe it, and "me" points to the cart. Written by the chat writer and
 * editable before any image is made. The image model draws it as a WhatsApp-style screenshot.
 */
export const ChatScript = z.object({
  language: CarouselLanguage,
  /** The friend's first name, shown in the chat header. */
  contactName: z.string().trim().min(1, 'Fill this in').max(20, 'Keep it under 20 characters'),
  /** Messages before the product card. */
  before: z.array(ChatMessage).min(CHAT_LIMITS.before.min).max(CHAT_LIMITS.before.max),
  /** The product card "me" sends: a photo, a bold title and a short line (the price comes from the offer). */
  card: z.object({
    title: copy(30),
    subtitle: copy(50),
    /** What the card's photo shows (English, for the image model; no text in it). */
    scene: sceneText,
  }),
  /** Messages after the card: the friend's reaction, and "me" pointing to the shopping cart. */
  after: z.array(ChatMessage).min(CHAT_LIMITS.after.min).max(CHAT_LIMITS.after.max),
});
export type ChatScript = z.infer<typeof ChatScript>;

export interface ChatScriptInput {
  product: Pick<ProductSnapshot, 'name' | 'brand' | 'description'>;
  language: CarouselLanguage;
  /** Optional direction from the Studio prompt box (occasion, audience, the friend's angle…). */
  direction?: string;
  /** The price the product card shows (exact texts): the conversation may mention it, never other prices. */
  offer?: OfferText | null;
}

/** Port: writes the chat writer request and turns the model's answer into a valid script (server-side only). */
export interface ChatWriter {
  readonly version: string;
  /** `feedback`: review notes on a previous draft, for one rewrite. */
  request(input: ChatScriptInput, feedback?: readonly string[]): PlannerRequest;
  /** Repairs harmless overflows (too long, too many) and validates; throws on anything else. */
  parse(output: unknown, language: CarouselLanguage): ChatScript;
  /** Copy-quality notes on a valid script (empty = fine). They drive one rewrite and never block. */
  review(script: ChatScript, input: ChatScriptInput): string[];
}

export const CHAT_WRITER = Symbol('CHAT_WRITER');

// ---- Headline suggestions ----

export interface HeadlineInput {
  product: Pick<ProductSnapshot, 'name' | 'brand' | 'description'>;
  language: CarouselLanguage;
}

/** Port: asks a text model for problem-question headlines and validates the answer (server-side only). */
export interface HeadlineWriter {
  readonly version: string;
  /** `feedback`: review notes on a previous draft, for one rewrite. */
  request(input: HeadlineInput, feedback?: readonly string[]): PlannerRequest;
  /** Keeps the usable suggestions (trimmed, within TEXT_LIMITS.headline); throws when none are left. */
  parse(output: unknown): string[];
  /** Copy-quality notes on usable suggestions (empty = fine). They drive one rewrite and never block. */
  review(headlines: readonly string[], input: HeadlineInput): string[];
}

export const HEADLINE_WRITER = Symbol('HEADLINE_WRITER');

/** A part of an image that overlay text must not cover, as fractions (0–1) of the image. */
export interface FocusArea {
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Port: asks a vision text model where the important parts of a generated photo are (server-side only). */
export interface FocusFinder {
  readonly version: string;
  request(): PlannerRequest;
  /** The parts as fractions of the image; null when the answer is unusable (the caller falls back). */
  parse(output: unknown): FocusArea[] | null;
}

// ---- Post templates (TikTok Shop carousels of 2 or 3 slides) ----
//
// Seven templates. Their PROMPT TEXT, name and on/off switch live in the prompt library
// (category `post-templates`, key = template id), so they can be edited or switched off without
// code. Their SHAPE (which slide does what, where the text goes, which slide builds on another)
// is fixed here, because the renderer and the checks depend on it.

export const POST_TEMPLATE_IDS = ['verhaal', 'meme', 'persoon_vraag', 'whatsapp', 'what_do_you_mean', 'probleem_oplossing', 'slechte_goede_rij', 'prijs_check'] as const;
export const PostTemplateId = z.enum(POST_TEMPLATE_IDS);
export type PostTemplateId = z.infer<typeof PostTemplateId>;

/** Every post has 2 or 3 slides: never 1, never more than 3. */
export const MIN_POST_SLIDES = 2;
export const MAX_POST_SLIDES = 3;
export const PostSlideCount = z.union([z.literal(2), z.literal(3)]);
export type PostSlideCount = z.infer<typeof PostSlideCount>;

/** How the product is shown where a template leaves it open: a woman or a man with it, or on display. */
export const PRODUCT_SHOTS = ['woman', 'man', 'display'] as const;
export const ProductShot = z.enum(PRODUCT_SHOTS);
export type ProductShot = z.infer<typeof ProductShot>;

/**
 * Who a product is made for (set per product by the ProductNamer): heels and eyeliner are worn by
 * a woman, a beard trimmer is used by a man. The other gender only appears as someone who GIVES it.
 */
export const PRODUCT_AUDIENCES = ['women', 'men', 'all'] as const;
export const ProductAudience = z.enum(PRODUCT_AUDIENCES);
export type ProductAudience = z.infer<typeof ProductAudience>;

/** Product shots the code may pick for an audience (a man never wears a women's product, and the reverse). */
export function shotsFor(audience: ProductAudience | null | undefined): readonly ProductShot[] {
  if (audience === 'women') return ['woman', 'display'];
  if (audience === 'men') return ['man', 'display'];
  return PRODUCT_SHOTS;
}

/**
 * Underwear and swimwear: never shown worn on a post (a close-up of a worn bra or bikini is
 * suggestive, see CONTENT_RULES_IMAGE), so `choosePost` makes the shot "display". Matched on whole
 * words of the shop title, so "bikinilijn" (a shaver) or "anti-slip" don't count.
 */
const INTIMATE_WEAR = [
  'bh', "bh's", 'beha', 'bra', 'bras', 'bralette', 'lingerie', 'ondergoed', 'onderbroek', 'onderbroeken', 'slipje', 'slipjes',
  'boxershort', 'boxershorts', 'panties', 'thong', 'underwear', 'briefs', 'bikini', "bikini's", 'bikinis', 'badpak', 'badpakken',
  'zwembroek', 'zwembroeken', 'zwemkleding', 'badmode', 'swimsuit', 'swimwear', 'unterwäsche', 'badeanzug', 'soutien-gorge', 'shapewear',
] as const;
const INTIMATE_PATTERN = new RegExp(`(^|[^\\p{L}'])(${INTIMATE_WEAR.join('|')})(?=$|[^\\p{L}'])`, 'iu');

/** Is this underwear or swimwear (by its shop title)? Only the first 160 characters of a description count. */
export function isIntimateWear(product: { name: string; description?: string | null }): boolean {
  return INTIMATE_PATTERN.test(product.name) || INTIMATE_PATTERN.test((product.description ?? '').slice(0, 160));
}

/** A season that changes how post photos look (lights, decorations). */
export type PostSeason = 'christmas';

/** The season of a day (UTC): 1–26 December is Christmas; the rest of the year has none. */
export function seasonFor(date: Date): PostSeason | null {
  return date.getUTCMonth() === 11 && date.getUTCDate() <= 26 ? 'christmas' : null;
}

/** WhatsApp template: variant A = chat + product (2 slides), B = moment + chat + product (3 slides). */
export type PostVariant = 'A' | 'B';

/** Recent hooks given to the planner so it doesn't repeat itself. */
export const RECENT_HOOKS = 30;

export const POST_LIMITS = {
  wordsPerText: 15,
  textsPerSlide: 2,
  emojisPerSlide: 3,
  boardWords: 9,
  collageLabelWords: 5,
  ctaWords: 6,
  textChars: 110,
  hookChars: 160,
  captionChars: 400,
} as const;

/** Where and how Ellie's editor sets a slide's text (the image model never draws text). */
export const POST_LAYOUTS = [
  /** White, no outline, lower third (above the caption zone). */
  'caption-bottom',
  /** White, centred in the middle, soft shadow. */
  'caption-center',
  /** White with a black outline, in the calm part of the image. */
  'caption-outline',
  /** White with a black outline at the top; an optional second, smaller line under it. */
  'top-outline',
  /** Big yellow capitals, centred, over 3–4 lines. */
  'yellow-caps',
  /** Two signs above the two booths (left = bad choice, right = this product). */
  'two-boards',
  /** Ad: 2–3 benefits, each with an icon. */
  'ad-benefits',
  /** A label in a corner with the offer, plus an optional caption. */
  'corner-label',
  /** One caption, or three short labels over a three-photo collage. */
  'collage-labels',
  /** The whole slide is a chat screen drawn by Ellie (no image model). */
  'chat',
] as const;
export type PostLayout = (typeof POST_LAYOUTS)[number];

/** Text count per layout (min, max). Chats use the variant's message limits instead. */
export const LAYOUT_TEXTS: Record<Exclude<PostLayout, 'chat'>, { min: number; max: number }> = {
  'caption-bottom': { min: 0, max: 2 },
  'caption-center': { min: 1, max: 2 },
  'caption-outline': { min: 1, max: 2 },
  'top-outline': { min: 1, max: 2 },
  'yellow-caps': { min: 1, max: 1 },
  'two-boards': { min: 2, max: 2 },
  'ad-benefits': { min: 2, max: 3 },
  'corner-label': { min: 0, max: 1 },
  'collage-labels': { min: 1, max: 3 },
};

/** Chat messages per WhatsApp variant. */
export const CHAT_MESSAGES: Record<PostVariant, { min: number; max: number }> = { A: { min: 2, max: 5 }, B: { min: 4, max: 6 } };

export const PostSlideRole = z.enum(['hook', 'chat', 'product']);
export type PostSlideRole = z.infer<typeof PostSlideRole>;

/** What the image looks like: a phone photo, an absurd meme photo, a polished ad, a cartoon, a collage, or Ellie's chat screen. */
export type PostImageKind = 'photo' | 'meme' | 'ad' | 'cartoon' | 'collage' | 'chat';

/** The shape of one slide. */
export interface PostSlideShape {
  role: PostSlideRole;
  layout: PostLayout;
  image: PostImageKind;
  /**
   * How the image builds on slide 1: `identity` = the same person, `edit` = slide 1's image edited
   * (same room, angle and light), `none` = independent.
   */
  chain: 'none' | 'identity' | 'edit';
  /** Must the product be visible? `any` = up to the planner. */
  product: 'yes' | 'no' | 'any';
  /** The post's product shot (woman/man/display) applies to this slide. */
  usesShot: boolean;
  /** A call to action ("Haal hem nu") with arrows down: required, allowed or not here. */
  cta: 'required' | 'optional' | 'none';
  /** Ellie draws an arrow to the right ("swipe"). */
  swipeArrow?: boolean;
}

export interface PostTemplateShape {
  /** Fixed on-slide language (what_do_you_mean is always English); absent = the post's language. */
  language?: CarouselLanguage;
  slides: Record<PostSlideCount, PostSlideShape[]>;
}

const S = (shape: Partial<PostSlideShape> & Pick<PostSlideShape, 'role' | 'layout' | 'image'>): PostSlideShape => ({
  chain: 'none',
  product: 'yes',
  usesShot: false,
  cta: 'none',
  ...shape,
});

export const POST_TEMPLATE_SHAPES: Record<PostTemplateId, PostTemplateShape> = {
  verhaal: {
    slides: {
      2: [
        S({ role: 'hook', layout: 'caption-bottom', image: 'photo', usesShot: true }),
        S({ role: 'product', layout: 'caption-bottom', image: 'photo', chain: 'identity', usesShot: true, cta: 'optional' }),
      ],
      3: [
        S({ role: 'hook', layout: 'caption-bottom', image: 'photo', usesShot: true }),
        S({ role: 'product', layout: 'caption-bottom', image: 'photo', chain: 'identity', usesShot: true }),
        S({ role: 'product', layout: 'caption-bottom', image: 'photo', cta: 'optional' }),
      ],
    },
  },
  meme: {
    slides: {
      2: [
        S({ role: 'hook', layout: 'caption-outline', image: 'meme', product: 'no', swipeArrow: true }),
        S({ role: 'product', layout: 'ad-benefits', image: 'ad', usesShot: true, cta: 'required' }),
      ],
      3: [
        S({ role: 'hook', layout: 'caption-outline', image: 'meme', product: 'no', swipeArrow: true }),
        S({ role: 'product', layout: 'ad-benefits', image: 'ad', usesShot: true }),
        S({ role: 'product', layout: 'caption-outline', image: 'photo', usesShot: true, cta: 'required' }),
      ],
    },
  },
  persoon_vraag: {
    slides: {
      2: [
        S({ role: 'hook', layout: 'caption-center', image: 'photo', product: 'no' }),
        S({ role: 'product', layout: 'top-outline', image: 'photo', cta: 'optional' }),
      ],
      3: [
        S({ role: 'hook', layout: 'caption-center', image: 'photo', product: 'no' }),
        S({ role: 'product', layout: 'top-outline', image: 'photo' }),
        S({ role: 'product', layout: 'caption-center', image: 'photo', usesShot: true, cta: 'required' }),
      ],
    },
  },
  whatsapp: {
    slides: {
      // Variant A
      2: [
        S({ role: 'hook', layout: 'chat', image: 'chat', product: 'no' }),
        S({ role: 'product', layout: 'collage-labels', image: 'collage', cta: 'optional' }),
      ],
      // Variant B
      3: [
        S({ role: 'hook', layout: 'caption-center', image: 'photo', product: 'no', swipeArrow: true }),
        S({ role: 'chat', layout: 'chat', image: 'chat', product: 'no' }),
        S({ role: 'product', layout: 'corner-label', image: 'photo', cta: 'optional' }),
      ],
    },
  },
  what_do_you_mean: {
    language: 'en',
    slides: {
      2: [
        S({ role: 'hook', layout: 'yellow-caps', image: 'photo', product: 'no' }),
        S({ role: 'product', layout: 'top-outline', image: 'photo', cta: 'optional' }),
      ],
      3: [
        S({ role: 'hook', layout: 'yellow-caps', image: 'photo', product: 'no' }),
        S({ role: 'product', layout: 'top-outline', image: 'photo' }),
        S({ role: 'product', layout: 'caption-bottom', image: 'photo', usesShot: true, cta: 'optional' }),
      ],
    },
  },
  probleem_oplossing: {
    slides: {
      2: [
        S({ role: 'hook', layout: 'caption-outline', image: 'photo', product: 'no' }),
        S({ role: 'product', layout: 'caption-outline', image: 'photo', chain: 'edit', cta: 'optional' }),
      ],
      3: [
        S({ role: 'hook', layout: 'caption-outline', image: 'photo', product: 'no' }),
        S({ role: 'product', layout: 'caption-outline', image: 'photo', chain: 'edit' }),
        S({ role: 'product', layout: 'caption-outline', image: 'photo', cta: 'required' }),
      ],
    },
  },
  slechte_goede_rij: {
    slides: {
      2: [
        S({ role: 'hook', layout: 'two-boards', image: 'cartoon', product: 'yes' }),
        S({ role: 'product', layout: 'caption-bottom', image: 'photo', cta: 'required' }),
      ],
      3: [
        S({ role: 'hook', layout: 'two-boards', image: 'cartoon', product: 'yes' }),
        S({ role: 'product', layout: 'caption-bottom', image: 'photo' }),
        S({ role: 'product', layout: 'caption-bottom', image: 'photo', usesShot: true, cta: 'required' }),
      ],
    },
  },
  // Someone can't believe the price; the post never names it and sends people to the cart to look.
  prijs_check: {
    slides: {
      2: [
        S({ role: 'hook', layout: 'caption-center', image: 'photo', product: 'no' }),
        S({ role: 'product', layout: 'top-outline', image: 'photo', cta: 'required' }),
      ],
      3: [
        S({ role: 'hook', layout: 'caption-center', image: 'photo', product: 'no' }),
        S({ role: 'product', layout: 'top-outline', image: 'photo' }),
        S({ role: 'product', layout: 'caption-center', image: 'photo', usesShot: true, cta: 'required' }),
      ],
    },
  },
};

/** The shape of every slide of a post. */
export function postSlideShapes(templateId: PostTemplateId, slideCount: PostSlideCount): PostSlideShape[] {
  return POST_TEMPLATE_SHAPES[templateId].slides[slideCount];
}

/** The on-slide language of a post (a template may fix it). */
export function postLanguage(templateId: PostTemplateId, language: CarouselLanguage): CarouselLanguage {
  return POST_TEMPLATE_SHAPES[templateId].language ?? language;
}

/**
 * The story angle of a post's hook: WHY someone swipes, apart from the template (which decides HOW
 * it looks). Taken from what scores on TikTok Shop carousels (docs/research/tiktok-carousel-patterns.md).
 * The planner instructions per angle live in prompt-engine `domain/post-angles.ts`.
 */
export const POST_ANGLES = ['kleingeld', 'vriendentip', 'prijsreactie', 'cadeau', 'relatie', 'herkenning'] as const;
export const PostAngle = z.enum(POST_ANGLES);
export type PostAngle = z.infer<typeof PostAngle>;

/**
 * The angles that fit a template's own concept. Empty = the template IS the angle (problem/solution,
 * the two queues, the price check): no angle is given.
 */
export const TEMPLATE_ANGLES: Record<PostTemplateId, readonly PostAngle[]> = {
  verhaal: POST_ANGLES,
  meme: ['kleingeld', 'vriendentip', 'prijsreactie', 'herkenning'],
  persoon_vraag: ['kleingeld', 'cadeau', 'relatie', 'herkenning'],
  whatsapp: ['kleingeld', 'vriendentip', 'prijsreactie', 'cadeau', 'relatie'],
  what_do_you_mean: ['relatie', 'cadeau'],
  probleem_oplossing: [],
  slechte_goede_rij: [],
  prijs_check: [],
};

/** "Kleingeld" (money/budget) scored best on both researched accounts, so it comes up twice as often. */
export const ANGLE_WEIGHTS: Record<PostAngle, number> = { kleingeld: 2, vriendentip: 1, prijsreactie: 1, cadeau: 1, relatie: 1, herkenning: 1 };

/** What the code decided for one post before the planner writes it. */
export interface PostChoice {
  templateId: PostTemplateId;
  slideCount: PostSlideCount;
  productShot: ProductShot;
  /** WhatsApp only: A for 2 slides, B for 3. */
  variant: PostVariant | null;
  /** Who the product is for; the person using or wearing it matches (absent/null = anyone). */
  audience?: ProductAudience | null;
  /** The hook's story angle (absent/null = the template's own concept, or a post from before angles). */
  angle?: PostAngle | null;
  /** Underwear or swimwear (`isIntimateWear`): the shot is "display" and nobody wears it on any slide. */
  intimate?: boolean;
}

/**
 * Picks a post's template, slide count and product shot (the code decides, never the model):
 * - template: the user's choice wins; otherwise an equal chance among the active templates,
 *   never the product's previous template unless only one is active (a chosen angle narrows
 *   this to the templates it fits);
 * - slides: 2 or 3 (a user choice wins);
 * - WhatsApp: variant A for 2 slides, B for 3;
 * - product shot: a woman or a man only when the product's audience allows it (a user choice wins);
 *   underwear and swimwear (`intimate`) are always "display", whatever was asked;
 * - angle: among the angles the template fits (`TEMPLATE_ANGLES`, weighted by `ANGLE_WEIGHTS`),
 *   never the product's previous angle when another fits; a user choice wins when the template
 *   fits it. Drawn last, so the other choices for a seed stay what they were before angles.
 */
export function choosePost(input: {
  active: readonly PostTemplateId[];
  previous?: PostTemplateId | string | null;
  previousAngle?: PostAngle | string | null;
  audience?: ProductAudience | null;
  intimate?: boolean;
  requested?: { templateId?: PostTemplateId | null; slideCount?: PostSlideCount | null; productShot?: ProductShot | null; angle?: PostAngle | null };
  rng: () => number;
}): PostChoice {
  const pick = <T>(list: readonly T[]): T => list[Math.min(list.length - 1, Math.floor(input.rng() * list.length))]!;
  let templateId = input.requested?.templateId ?? null;
  if (!templateId) {
    if (input.active.length === 0) throw new Error('No active post templates');
    // A chosen angle only picks among the templates it fits (when one is on).
    const wanted = input.requested?.angle;
    const fitting = wanted ? input.active.filter((t) => TEMPLATE_ANGLES[t].includes(wanted)) : [];
    const pool = fitting.length > 0 ? fitting : input.active;
    const fresh = pool.length > 1 ? pool.filter((t) => t !== input.previous) : pool;
    templateId = pick(fresh.length > 0 ? fresh : pool);
  }
  const slideCount: PostSlideCount = input.requested?.slideCount ?? (input.rng() < 0.5 ? 2 : 3);
  // Drawn as before (same rng use), then overridden: underwear and swimwear are never worn on a post.
  const shot = input.requested?.productShot ?? pick(shotsFor(input.audience));
  const productShot: ProductShot = input.intimate ? 'display' : shot;
  const angle = chooseAngle(templateId, input.requested?.angle ?? null, input.previousAngle ?? null, input.rng);
  return {
    templateId,
    slideCount,
    productShot,
    variant: templateId === 'whatsapp' ? (slideCount === 2 ? 'A' : 'B') : null,
    ...(input.audience ? { audience: input.audience } : {}),
    angle,
    ...(input.intimate ? { intimate: true } : {}),
  };
}

function chooseAngle(templateId: PostTemplateId, requested: PostAngle | null, previous: string | null, rng: () => number): PostAngle | null {
  const fits = TEMPLATE_ANGLES[templateId];
  if (fits.length === 0) return null;
  if (requested && fits.includes(requested)) return requested;
  const fresh = fits.length > 1 ? fits.filter((a) => a !== previous) : fits;
  const total = fresh.reduce((sum, a) => sum + ANGLE_WEIGHTS[a], 0);
  let roll = rng() * total;
  for (const angle of fresh) {
    roll -= ANGLE_WEIGHTS[angle];
    if (roll < 0) return angle;
  }
  return fresh[fresh.length - 1]!;
}

const postText = z.string().trim().min(1).max(POST_LIMITS.textChars);

export const PostSlide = z.object({
  nummer: z.number().int().min(1).max(MAX_POST_SLIDES),
  rol: PostSlideRole,
  /** The texts on the slide (chats: one message per item, "A: …" or "B: …"). */
  tekst: z.array(postText).max(8),
  /** Optional icon per text (ad benefits), same order as `tekst`. */
  iconen: z.array(BenefitIcon).max(8).optional(),
  /** Short call to action with arrows down ("Haal hem nu"), when the slide has one. */
  oproep: z.string().trim().min(1).max(40).optional(),
  /** What the camera sees, without any text (English). */
  beeldprompt: z.string().trim().min(10).max(700),
  /** Is the product visible in this image? */
  toont_product: z.boolean(),
});
export type PostSlide = z.infer<typeof PostSlide>;

/** The planner's answer: the JSON from the template brief, checked by `checkPostPlan`. */
export const PostPlan = z.object({
  template: PostTemplateId,
  /** The chosen hook (probleem_oplossing: a short description of the problem). */
  hook: z.string().trim().min(1).max(POST_LIMITS.hookChars),
  slides: z.array(PostSlide).min(MIN_POST_SLIDES).max(MAX_POST_SLIDES),
  caption: z.string().trim().min(1).max(POST_LIMITS.captionChars),
});
export type PostPlan = z.infer<typeof PostPlan>;

/** A chat line "A: text" / "B: text"; "[bijlage] …" / "[attachment] …" marks a funny attachment. */
export interface PostChatMessage {
  from: 'a' | 'b';
  text: string;
  attachment: boolean;
}

export function parseChatLine(line: string): PostChatMessage | null {
  const match = /^\s*([AaBb])\s*[:：]\s*(.+)$/s.exec(line);
  if (!match) return null;
  const body = match[2]!.trim();
  const attachment = /^\[(bijlage|attachment|anhang|pièce jointe)\]\s*/i.exec(body);
  const text = attachment ? body.slice(attachment[0].length).trim() : body;
  if (!text) return null;
  return { from: match[1]!.toLowerCase() as 'a' | 'b', text, attachment: Boolean(attachment) };
}

/**
 * The chat line whose attachment becomes a real photo (the first one): the image model draws the
 * picture from its description and Ellie puts it in the chat as a shared photo. Null = the chat is
 * drawn by Ellie alone (no image model, no credits).
 */
export function chatPhotoMessage(messages: readonly PostChatMessage[] | undefined): PostChatMessage | null {
  return messages?.find((m) => m.attachment) ?? null;
}

/**
 * The photo attachment of a post's chat slide, or null. That photo is always a plain photo of the
 * product alone (no people, no added text), so it gets the product references.
 */
export function postChatPhoto(post: { choice: PostChoice; plan: PostPlan; index: number }): PostChatMessage | null {
  const shape = postSlideShapes(post.choice.templateId, post.choice.slideCount)[post.index];
  const slide = post.plan.slides[post.index];
  if (shape?.layout !== 'chat' || !slide) return null;
  return chatPhotoMessage(slide.tekst.map(parseChatLine).filter((m): m is PostChatMessage => m !== null));
}

const words = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;

/**
 * Hard checks on a plan for the code's choice (empty = valid). A plan that fails is generated
 * once more; failing again is an error for that post.
 */
export function checkPostPlan(plan: PostPlan, choice: PostChoice): string[] {
  const errors: string[] = [];
  if (plan.template !== choice.templateId) errors.push(`template must be "${choice.templateId}", got "${plan.template}"`);
  if (plan.slides.length < MIN_POST_SLIDES || plan.slides.length > MAX_POST_SLIDES) errors.push('a post has 2 or 3 slides');
  if (plan.slides.length !== choice.slideCount) errors.push(`expected ${choice.slideCount} slides, got ${plan.slides.length}`);
  const shapes = postSlideShapes(choice.templateId, choice.slideCount);
  plan.slides.forEach((slide, i) => {
    const at = `slide ${i + 1}`;
    if (slide.nummer !== i + 1) errors.push(`${at}: nummer must be ${i + 1}`);
    const shape = shapes[i];
    if (!shape) return;
    if (slide.rol !== shape.role) errors.push(`${at}: rol must be "${shape.role}"`);
    if (shape.product === 'yes' && !slide.toont_product) errors.push(`${at}: the product must be visible`);
    if (shape.product === 'no' && slide.toont_product) errors.push(`${at}: the product must not be visible yet`);
    if (shape.cta === 'required' && !slide.oproep) errors.push(`${at}: needs a short call to action ("oproep")`);
    if (shape.cta === 'none' && slide.oproep) errors.push(`${at}: no call to action here`);
    if (shape.layout === 'chat') {
      const limits = CHAT_MESSAGES[choice.variant ?? 'A'];
      if (slide.tekst.length < limits.min || slide.tekst.length > limits.max) errors.push(`${at}: the chat needs ${limits.min}–${limits.max} messages`);
      slide.tekst.forEach((line, k) => {
        if (!parseChatLine(line)) errors.push(`${at}: message ${k + 1} must start with "A:" or "B:"`);
      });
      if (!slide.tekst.some((l) => parseChatLine(l)?.from === 'a') || !slide.tekst.some((l) => parseChatLine(l)?.from === 'b')) errors.push(`${at}: the chat needs both A and B`);
      return;
    }
    const limits = LAYOUT_TEXTS[shape.layout];
    if (slide.tekst.length < limits.min || slide.tekst.length > limits.max) errors.push(`${at}: needs ${limits.min}–${limits.max} texts`);
    const maxWords = shape.layout === 'two-boards' ? POST_LIMITS.boardWords : shape.layout === 'collage-labels' && slide.tekst.length > 1 ? POST_LIMITS.collageLabelWords : POST_LIMITS.wordsPerText;
    slide.tekst.forEach((text, k) => {
      if (words(text) > maxWords) errors.push(`${at}: text ${k + 1} has more than ${maxWords} words`);
    });
    if (slide.oproep && words(slide.oproep) > POST_LIMITS.ctaWords) errors.push(`${at}: the call to action has more than ${POST_LIMITS.ctaWords} words`);
  });
  const last = plan.slides[plan.slides.length - 1];
  if (last && !last.toont_product) errors.push('the last slide must show the product');
  const priced = [plan.hook, plan.caption, ...plan.slides.flatMap((s) => [...s.tekst, s.oproep ?? ''])].find(namesPrice);
  if (priced) errors.push(`"${priced}" names a price or discount; posts never do (prices in TikTok Shop change)`);
  return errors;
}

/**
 * A price, amount or percentage ("€ 19,95", "20 euro", "-30%"). Posts never name one: prices in
 * TikTok Shop change with every sale and a wrong one gets flagged as a false price claim, so the
 * copy teases instead ("voor bijna niks").
 */
export function namesPrice(text: string): boolean {
  return /[€$£]\s*\d|\d\s*[€$£]|\d\s*(euro|eur|cent)\b|\d\s*%|%\s*\d/i.test(text);
}

/** The call to action on a post's last slide always sends people to the shopping cart. */
export const CART_CLICK: Record<CarouselLanguage, string> = {
  nl: 'Klik op het winkelmandje 🛒',
  en: 'Tap the shopping cart 🛒',
  de: 'Tipp auf den Warenkorb 🛒',
  fr: 'Clique sur le panier 🛒',
};

const CART_WORDS: Record<CarouselLanguage, RegExp> = {
  nl: /winkelmand|winkelwag|mandje/i,
  en: /\bcart\b|basket/i,
  de: /warenkorb/i,
  fr: /panier/i,
};

/** True when a call to action names the shopping cart in the post's language. */
export function namesCart(text: string, language: CarouselLanguage): boolean {
  return CART_WORDS[language].test(text);
}

export interface PostPlanInput {
  choice: PostChoice;
  /** The template brief from the prompt library (`post-templates/<id>`). */
  templatePrompt: string;
  product: Pick<ProductSnapshot, 'name' | 'brand' | 'description'>;
  /** "€19,95"; null = no price known (the post names none). */
  price: string | null;
  /** The offer in words; null = no offer (the post names no deal or discount). */
  offer: OfferText | null;
  language: CarouselLanguage;
  /** Hooks used recently (newest first, at most `RECENT_HOOKS`). */
  recentHooks: readonly string[];
  /** Photos are attached to the request; this only tells the model how many. */
  photoCount: number;
  /** Optional direction from the Studio prompt box. */
  direction?: string;
  /** Description of the saved avatar, when one is used: people must match it. */
  avatar?: string | null;
  /** The slides' format: '9:16' (default, Studio posts) or '3:4' (Daily Drops). */
  aspectRatio?: string;
}

/** Port: writes the post planner request, parses and checks the answer (server-side only). */
export interface PostPlanner {
  readonly version: string;
  /** `feedback`: notes on a previous draft (check errors or review notes), for one rewrite. */
  request(input: PostPlanInput, feedback?: readonly string[]): PlannerRequest;
  /** Repairs harmless overflows and validates the JSON AND the choice (`checkPostPlan`); throws ValidationError otherwise. */
  parse(output: unknown, input: PostPlanInput): PostPlan;
  /** Copy notes on a valid plan (empty = fine): drive one rewrite, never block. */
  review(plan: PostPlan, input: PostPlanInput): string[];
}

export const POST_PLANNER = Symbol('POST_PLANNER');

/** The prompt-library key of a post template (preset keys are kebab-case). */
export function postTemplatePresetKey(id: PostTemplateId): string {
  return id.replace(/_/g, '-');
}

/** A post's caption as stored: the text with the cart line last, and its hashtags apart (normalised, unique). */
export function splitPostCaption(caption: string, language: CarouselLanguage): { caption: string; hashtags: string[] } {
  const tags = [...caption.matchAll(/#[\p{L}\p{N}_]+/gu)].map((m) => m[0].toLowerCase());
  const text = caption.replace(/#[\p{L}\p{N}_]+/gu, '').replace(/[ \t]+/g, ' ').replace(/\s+\n/g, '\n').trim();
  return { caption: withCartCta(text, language), hashtags: [...new Set(tags)].slice(0, MAX_HASHTAGS) };
}

/** Seeded random source for `choosePost` (FNV-1a + mulberry32): the same seed always makes the same choice. */
export function seededChoiceRng(seed: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  let state = h >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Images the image model makes for a post. A chat slide is drawn by Ellie for free, unless its chat
 * shares a photo (the image model makes that photo). Without a plan: the most it can cost.
 */
export function paidPostSlides(templateId: PostTemplateId, slideCount: PostSlideCount, plan?: Pick<PostPlan, 'slides'> | null): number {
  return postSlideShapes(templateId, slideCount).filter((shape, i) => {
    if (shape.layout !== 'chat') return true;
    if (!plan) return true;
    const lines = plan.slides[i]?.tekst ?? [];
    return chatPhotoMessage(lines.map(parseChatLine).filter((m): m is PostChatMessage => m !== null)) !== null;
  }).length;
}

/** The most a post can cost in images (3 slides, none drawn by Ellie): for up-front credit checks. */
export const MAX_PAID_POST_SLIDES = MAX_POST_SLIDES;
