import { CART_CTA, type BenefitIcon, type CarouselPlan, type CarouselRole, type OfferText, type SlideOverlay } from '../../contracts';
import type { LayerContext, PromptDraft, PromptLayer } from '../prompt-draft';
import { CRISP_TEXT, CRISP_TEXT_NEGATIVE, brandLook } from '../brand-look';
import { addAppealFor } from './appeal';
import { describePerson } from './person';

const ICON_WORDS: Record<BenefitIcon, string> = {
  thermometer: 'thermometer',
  stretch: 'outward-pointing arrows',
  ruler: 'measuring tape',
  sparkle: 'sparkle',
  heart: 'heart',
  shield: 'shield',
  leaf: 'leaf',
  bolt: 'lightning bolt',
  clock: 'clock',
  droplet: 'water droplet',
  sun: 'sun',
  star: 'star',
  check: 'check mark',
  gift: 'gift box',
  truck: 'delivery truck',
  tag: 'price tag',
};

const SLIDE_NO: Record<CarouselRole, number> = { problem: 1, solution: 2, conversion: 3 };

/**
 * One slide of a product carousel: the scene from the plan, the same person on every slide, and
 * the slide's copy laid out as designed graphic elements (badges, speech bubbles, benefit pills,
 * a CTA button). Replaces the subject and text layers for carousel slides.
 */
export class CarouselSlideLayer implements PromptLayer {
  readonly name = 'carousel-slide';

  apply(context: LayerContext, draft: PromptDraft): void {
    const { input, presets, provider } = context;
    if (!input.slide || !input.product) return;
    const { role, plan } = input.slide;
    const avatarDescribed = input.avatar && Object.keys(input.avatar.attributes).length > 0;
    const person = avatarDescribed ? describePerson(input.avatar!, presets, provider, draft) : plan.persona;
    const product = `the ${input.product.brand} ${input.product.name}`;
    const intro = `Slide ${SLIDE_NO[role]} of a 3-slide TikTok Shop carousel that tells one story with the same person on every slide.`;

    const who = `The person: ${capitalise(person.trim().replace(/[.\s]+$/, ''))}.`;
    draft.add('subject', this.name, `${intro} ${subjectFor(role, plan, product)} ${who}`);
    addAppealFor(draft, this.name, input.avatar);
    if (input.slide.textMode === 'overlay') {
      // Ellie's editor sets the copy afterwards (slideOverlay): a clean photo with calm space where it goes.
      draft.add('text', this.name, `${overlaySpace(role, plan)} ${NO_TEXT}`);
      draft.addNegative('text, letters, captions, labels, watermark, logos, badges, buttons, graphic panels, icons');
      if (role === 'problem') draft.addNegative(`${product}, product packaging`);
      return;
    }
    draft.add('text', this.name, `${textFor(role, plan, context.texts)} ${onlyText(slideTexts(role, plan, context.texts))} ${brandLook(input.product.brandStyle)} ${CRISP_TEXT} ${TEXT_RULES}`);
    draft.addNegative('misspelled text, extra words, duplicated text, garbled letters, random logos');
    draft.addNegative(CRISP_TEXT_NEGATIVE);
    if (role === 'problem') draft.addNegative(`${product}, product packaging`);
  }
}

/**
 * Overlay mode: the focus stays inside the safe area with calm background around it. After
 * generation the worker measures where the focus is and the editor puts the copy around it
 * (carouselLayers); its fixed zones are only the fallback when the focus can't be measured.
 */
const OVERLAY_SPACE: Record<CarouselRole, string> = {
  problem:
    'Text is added to this photo later, around its focus. The focus (the person, head to toe as far as shown) stays inside the central safe area, with a little calm background around it (wall, sky, street, soft blur).',
  solution:
    'Text is added to this photo later, around its focus. The focus (the person and the product) stays inside the central safe area, with a little calm background around it (wall, sky, street, soft blur). ' +
    'Add a circular close-up inset in the lower-left corner that shows: {detail}, as a photo only.',
  conversion:
    'Text is added to this photo later, around its focus. The focus (the person with the product) stands in the right half of the frame, inside the safe area; the left part of the frame is calm background (wall, room, street, soft blur).',
};

function overlaySpace(role: CarouselRole, plan: CarouselPlan): string {
  return OVERLAY_SPACE[role].replace('{detail}', plan.solution.detail.trim().replace(/[.\s]+$/, ''));
}

const NO_TEXT =
  'The image is a clean photograph with NO text, letters, numbers, labels, logos, badges, buttons, icons or graphic panels anywhere (text printed on the product itself stays exactly as it is).';

/** The slide's copy for the editor (overlay mode), with the offer resolved on the conversion slide. */
export function slideOverlay(role: CarouselRole, plan: CarouselPlan, offer: OfferText): SlideOverlay {
  switch (role) {
    case 'problem':
      return { role, headline: plan.problem.headline, captions: [...plan.problem.captions] };
    case 'solution':
      return { role, headline: plan.solution.headline, lines: [...plan.solution.lines] };
    case 'conversion':
      return {
        role,
        title: plan.conversion.title,
        benefits: plan.conversion.benefits.map((b) => ({ label: b.label, icon: b.icon })),
        claim: plan.conversion.claim,
        cta: CART_CTA[plan.language],
        offer: { ...offer },
      };
  }
}

const TEXT_RULES =
  'Every piece of text is spelled exactly as written (keep the accents and punctuation), fully legible on a phone, and inside the safe area. The graphics feel designed for this brand, not like a generic template. Add no other text, logos or watermarks.';

function subjectFor(role: CarouselRole, plan: CarouselPlan, product: string): string {
  switch (role) {
    case 'problem':
      return `A relatable, authentic photo of the person described below. ${plan.problem.scene} The frustration is clear at a glance. ${capitalise(product)} does not appear in this image.`;
    case 'solution':
      return `A photo of the same person, now happy and confident thanks to ${product}. ${plan.solution.scene}`;
    case 'conversion':
      return `The final sales slide: the same person with ${product} as the hero of the image. ${plan.conversion.scene}`;
  }
}

/**
 * What goes on each slide, as structure only (which elements, which words, where). How the
 * elements look comes from the brand's house style (brandLook), never from a fixed template.
 */
function textFor(role: CarouselRole, plan: CarouselPlan, offer: OfferText): string {
  switch (role) {
    case 'problem': {
      const captions = plan.problem.captions.map((c) => `"${c}"`).join(' and ');
      return (
        `Design the copy into the image: a headline label reading "${plan.problem.headline}" in the upper part, ` +
        `and ${plan.problem.captions.length === 1 ? 'a speech-bubble or caption card' : 'speech-bubble or caption cards'} reading ${captions}, ` +
        'placed beside the person, optionally with a small arrow towards the problem.'
      );
    }
    case 'solution':
      return (
        `Design the copy into the image: a headline label reading "${plan.solution.headline}", ` +
        `then large text lines reading ${plan.solution.lines.map((l) => `"${l}"`).join(' and ')}. ` +
        `Add a circular close-up inset that shows: ${plan.solution.detail}, linked to the product with a small arrow. The inset is a photo only: no text, label or caption in it or beside it.`
      );
    case 'conversion': {
      const pills = plan.conversion.benefits.map((b) => `a ${ICON_WORDS[b.icon]} icon with "${b.label}"`).join('; ');
      return (
        `Design the copy into the image: a large title reading "${plan.conversion.title}" at the top; ` +
        `a vertical list of benefit labels, each with a simple icon and a short text: ${pills}; ` +
        `a small sticker or badge reading "${plan.conversion.claim}"; ` +
        priceBlock(offer) +
        `and at the bottom a wide call-to-action button reading "${CART_CTA[plan.language]}" with a shopping-cart icon.`
      );
    }
  }
}

/** Every piece of copy a slide carries, in reading order (the offer only on the conversion slide). */
function slideTexts(role: CarouselRole, plan: CarouselPlan, offer: OfferText): string[] {
  switch (role) {
    case 'problem':
      return [plan.problem.headline, ...plan.problem.captions];
    case 'solution':
      return [plan.solution.headline, ...plan.solution.lines];
    case 'conversion':
      return [
        plan.conversion.title,
        ...plan.conversion.benefits.map((b) => b.label),
        plan.conversion.claim,
        ...[offer.deal, offer.bundle, offer.wasPrice, offer.price, offer.shipping].filter((t): t is string => Boolean(t)),
        CART_CTA[plan.language],
      ];
  }
}

/**
 * Image models like to "help" with extra captions (a label on the close-up, a repeated benefit).
 * Naming the exact set of texts keeps the slide to the approved copy.
 */
function onlyText(texts: readonly string[]): string {
  return `These ${texts.length} texts are the ONLY words on the slide, each shown once: ${texts.map((t) => `"${t}"`).join(', ')}. Do not add, repeat or paraphrase any other words, numbers or labels in the design (text printed on the product itself stays exactly as it is).`;
}

/** The offer on the last slide: deal badge and price block, right above the call to action (empty without an offer). */
function priceBlock(offer: OfferText): string {
  const parts: string[] = [];
  const badges = [offer.deal, offer.bundle].filter(Boolean);
  if (badges.length === 1) parts.push(`a large, bold deal badge reading "${badges[0]}" (a sticker or burst shape that clearly stands out)`);
  if (badges.length === 2) parts.push(`two bold deal badges side by side reading "${badges[0]}" and "${badges[1]}" (sticker or burst shapes that clearly stand out)`);
  if (offer.price && offer.wasPrice) {
    parts.push(`a price block with the old price "${offer.wasPrice}" small and crossed out with one clean strike-through line, next to the new price "${offer.price}" large and bold`);
  } else if (offer.price) {
    parts.push(`a clear price label reading "${offer.price}"`);
  }
  if (offer.shipping) parts.push(`a small label with a delivery-truck icon reading "${offer.shipping}"`);
  return parts.length ? `just above the button, ${parts.join(' and ')} (these prices spelled exactly as written); ` : '';
}

const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
