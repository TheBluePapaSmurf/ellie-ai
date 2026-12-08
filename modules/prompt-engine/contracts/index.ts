import { z } from 'zod';
import type { ModelSpec, ReferenceRole } from '@ellie/mod-models/contracts';
import type { AvatarAttributeValues, PresetCategory, PromptPreset } from '@ellie/mod-prompt-library/contracts';
import type { ScenePresetKeys, TemplateConfig } from '@ellie/mod-templates/contracts';

/** Bump on any change that alters prompt output; recorded with every generation. */
export const ENGINE_VERSION = '1.16.0';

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
export const MAX_HASHTAGS = 10;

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
