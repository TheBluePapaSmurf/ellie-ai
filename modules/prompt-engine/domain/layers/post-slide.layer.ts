import { supportsReferenceRole } from '@ellie/mod-models/contracts';
import { postSafeZone } from '@ellie/mod-prompt-library/contracts';
import {
  parseChatLine,
  postChatPhoto,
  postSlideShapes,
  type OverlayText,
  type PostChatMessage,
  type PostImageKind,
  type PostLayout,
  type PostChoice,
  type PostOverlay,
  type PostSeason,
  type PostTextSpot,
  type ProductAudience,
  type ProductShot,
  type PromptInput,
} from '../../contracts';
import type { LayerContext, PromptDraft, PromptLayer } from '../prompt-draft';
import { describePerson } from './person';
import { postTextSpot } from '../post-text-spot';
import { CAPTURE_LINE, EVERYDAY_PEOPLE, PERSON_IN_SCENE, REAL_PHOTO, postCapture } from '../post-capture';
import { describePostPerson, postPerson } from '../post-person';

const IMAGE_KIND: Record<PostImageKind, string> = {
  photo: REAL_PHOTO,
  meme: 'A photorealistic, absurdly funny meme photo: an exaggerated pose and expression, sharp and well lit, like a viral reaction image. Never a famous person or an existing character.',
  ad: 'A polished product advertisement image: the product large in the foreground on a clean, styled background, soft even light, premium and tidy, with calm space on one side.',
  cartoon: 'A colourful, cheerful flat cartoon illustration with clean shapes and bold colours (an illustration, not a photo).',
  collage: 'A vertical collage of three photos in one image: the whole product, its variants and a close-up detail, stacked with thin white gaps.',
  chat: '',
};

const SHOT: Record<ProductShot, string> = {
  woman: 'A woman holds, wears or uses the product naturally.',
  man: 'A man holds, wears or uses the product naturally.',
  display: 'The product on its own, nicely placed on a real surface, no person.',
};

/** A user-chosen shot of the other gender: they give it, the audience wears or uses it. */
const GIFT: Record<Exclude<ProductAudience, 'all'>, string> = {
  women: 'A man hands the product to his girlfriend as a gift; she holds, wears or uses it.',
  men: 'A woman hands the product to her boyfriend as a gift; he holds, wears or uses it.',
};

/** Who may wear or use the product, on every photo slide (heels and eyeliner on a woman, a beard trimmer on a man). */
const AUDIENCE: Record<Exclude<ProductAudience, 'all'>, string> = {
  women: 'This is a product for women: whoever wears or uses it (or anything like it) is a woman. A man may appear only as someone else in the scene or giving it as a gift, never wearing or using it himself.',
  men: 'This is a product for men: whoever wears or uses it (or anything like it) is a man. A woman may appear only as someone else in the scene or giving it as a gift, never wearing or using it herself.',
};

/** Who wears or uses the product on a slide with the post's shot (the audience in a gift shot); null = no one. */
function wearer(choice: PostChoice): 'woman' | 'man' | null {
  if (choice.productShot === 'display') return null;
  if (choice.audience === 'women') return 'woman';
  if (choice.audience === 'men') return 'man';
  return choice.productShot;
}

function shotLine(choice: PostChoice): string {
  const audience = choice.audience;
  if ((audience === 'women' && choice.productShot === 'man') || (audience === 'men' && choice.productShot === 'woman')) return GIFT[audience];
  return SHOT[choice.productShot];
}

/**
 * The photo composed around the text spot chosen for the slide (`postTextSpot`): that part stays
 * calm and empty, as TikTok creators shoot it, so the text never has to go on a face or the product.
 */
const COMPOSITION: Record<PostTextSpot, string> = {
  top: 'Composition: the subject sits in the lower two thirds of the frame; the upper third is calm, plain background (a wall, the ceiling, sky or a softly blurred room) with nothing important in it, where text is added later. A person keeps clear headroom above the head.',
  bottom: 'Composition: the subject sits in the upper part of the frame; a calm stretch of plain floor, table or background runs across the lower part (above the bottom strip), where text is added later.',
  'under-chin': 'Composition: a close phone-camera framing with the face in the upper half of the frame (the eyes about a third from the top); below the chin, the chest and plain clothing fill the frame calmly, where text is added later. Anything held stays beside the face or at the side, never in front of the chest.',
  left: 'Composition: the subject is in the right half of the frame; the left 40% is a calm, plain area (an empty wall, a doorway, sky or a softly blurred room) with nothing important in it, where text is added later.',
  right: 'Composition: the subject is in the left half of the frame; the right 40% is a calm, plain area (an empty wall, a doorway, sky or a softly blurred room) with nothing important in it, where text is added later.',
};

/** The season's look (`seasonFor` on the day the job was made); photo and meme slides only. */
const SEASON: Record<PostSeason, string> = {
  christmas:
    'It is the Christmas season: indoors, a few Christmas touches in the background (fairy lights, a small tree or a garland) and warm, cosy light; outdoors, a crisp winter day.',
};

/** Underwear and swimwear (`PostChoice.intimate`): shown on their own on every slide, never worn. */
const NOT_WORN = 'Nobody wears the product in this image: it is shown on its own (folded, laid flat or on a hanger).';

/** How big the product is in the photo: tiny products in a big room were a common fault. */
const PRODUCT_SIZE = {
  alone: 'The product fills about half of the frame width, sharp, with its label readable.',
  held: 'The product is large enough to recognise at a glance (at least a fifth of the frame width), sharp, never small in the background.',
};

/** Where Ellie's editor will put the text on layouts with fixed places (signs, collage panels): the image keeps that part calm. */
const SPACE: Record<Exclude<PostLayout, 'chat'>, string> = {
  'caption-bottom': 'Text is added later in the lower third: keep that area calm, with faces and the product above it.',
  'caption-center': 'Text is added later across the middle: keep the subject slightly above or below the centre, with calm background around it.',
  'caption-outline': 'Text is added later in the calm part of the image: leave some plain background (wall, floor, sky) beside the subject.',
  'top-outline': 'Text is added later at the top: keep the top quarter calm, the product in the middle.',
  'yellow-caps': 'Big text is added later in the lower middle: frame the face in the upper half of the image.',
  'two-boards': 'Above each booth hangs a large blank sign in a plain colour, with no letters on it (text is added later). The left booth is on the left half, the right booth on the right half.',
  'ad-benefits': 'Short benefit texts are added later on one side: keep a calm, plain area along the left side.',
  'corner-label': 'A small label is added later in the top-left corner: keep that corner calm.',
  'collage-labels': 'Short labels are added later on each photo: keep a calm strip at the top of each panel.',
};

/**
 * The two queues of slechte_goede_rij: the contrast is the joke, so it is fixed here and doesn't
 * depend on the planner's description.
 */
const TWO_QUEUES =
  'LEFT booth (the bad choice): red accents everywhere (red awning, red light, red tones); a long, crowded queue of angry, irritated people (frowning, arms crossed, shouting, checking the time); the booth is completely sold out, with empty shelves and empty boxes, and the cashier is panicking with hands on the head. ' +
  'RIGHT booth (the good choice): green and gold accents with a warm glow and sparkles; the shelves are full of the product; only ONE customer stands there, and the smiling cashier happily hands the product to that customer, who takes it and looks back at the camera with a big, happy smile.';

const NO_TEXT =
  'The image has NO text, letters, numbers, captions, labels, signs with words, logos, badges, buttons, arrows, icons or graphic panels anywhere (text printed on the product itself stays exactly as it is).';

/** The strip TikTok's caption covers: the bottom fifth of a 9:16 slide, only the bottom tenth of a 3:4 one. */
function safeLine(aspectRatio: string): string {
  const bottom = postSafeZone(aspectRatio).bottom;
  const strip = bottom >= 0.2 ? 'bottom fifth' : 'bottom tenth';
  return `Keep faces and the product out of the ${strip} of the frame, where the app shows its caption.`;
}

const CONTACT_NAMES: Record<string, readonly string[]> = {
  nl: ['Sanne', 'Lotte', 'Daan', 'Noa', 'Fleur', 'Bram', 'Iris', 'Jesse', 'Mila', 'Thijs'],
  en: ['Emma', 'Olivia', 'Jake', 'Mia', 'Liam', 'Chloe', 'Noah', 'Ava', 'Ethan', 'Grace'],
  de: ['Lena', 'Jonas', 'Mia', 'Paul', 'Lea', 'Finn', 'Hannah', 'Luca', 'Emilia', 'Ben'],
  fr: ['Léa', 'Hugo', 'Chloé', 'Louis', 'Jade', 'Lucas', 'Inès', 'Nathan', 'Manon', 'Théo'],
};

/**
 * One slide of a post template. Writes the text-free image prompt from the plan's description,
 * the template's image kind and the post's product shot; links slide 1's image where the template
 * builds on it (the same person, or an edit of the same room); and hands the copy to Ellie's
 * editor (`postOverlay`). Replaces the subject and text layers for post slides.
 */
export class PostSlideLayer implements PromptLayer {
  readonly name = 'post-slide';

  apply(context: LayerContext, draft: PromptDraft): void {
    const { input, model, presets, provider } = context;
    const post = input.post;
    if (!post || !input.product) return;
    const shapes = postSlideShapes(post.choice.templateId, post.choice.slideCount);
    const shape = shapes[post.index];
    const slide = post.plan.slides[post.index];
    if (!shape || !slide) return;

    const audienceRule = post.choice.audience && post.choice.audience !== 'all' ? AUDIENCE[post.choice.audience] : null;
    const product = `the ${input.product.brand} ${input.product.name}`.replace(/\s+/g, ' ');
    if (shape.layout === 'chat') {
      if (!postChatPhoto(post)) {
        draft.add('subject', this.name, 'A chat screen drawn by Ellie (no image model).');
        return;
      }
      // Only the shared photo comes from the image model (Ellie draws the chat around it): a plain
      // phone photo of the product alone, the way a friend snaps what they just got.
      draft.add(
        'subject',
        this.name,
        [
          `A plain phone photo of ${product} on its own, as a friend snaps it to send in a chat:`,
          'the product large and centred, lying or standing on an ordinary surface at home (a table, a bed, a bathroom shelf), natural daylight, slightly imperfect like a real snapshot (the picture is cropped to 3:4 in the chat).',
          'The product looks exactly like the product photos.',
          'No people, no hands, no faces, no body parts.',
        ].join(' '),
      );
      draft.add('text', this.name, NO_TEXT);
      draft.addNegative('people, person, hands, fingers, face, feet, text overlay, captions, watermark, chat bubbles, phone screen, user interface, screenshot, price tag, sign');
      return;
    }

    const ratio = input.aspectRatio === '3:4' ? '3:4' : '9:16';
    const intro = `Slide ${post.index + 1} of a ${shapes.length}-slide TikTok Shop photo carousel (${ratio}).`;
    const kind = shape.image === 'collage' && slide.tekst.length < 3 ? IMAGE_KIND.photo : IMAGE_KIND[shape.image];
    const shot = shape.usesShot && slide.toont_product && !input.avatar ? shotLine(post.choice) : null;
    const audience = shape.image !== 'collage' ? audienceRule : null;
    const size = !slide.toont_product || shape.image === 'collage' ? null : shape.image === 'ad' || (shape.usesShot && post.choice.productShot === 'display') ? PRODUCT_SIZE.alone : PRODUCT_SIZE.held;
    const shows = slide.toont_product ? [`${capitalise(product)} is clearly visible and looks exactly like the product photos.`, size].filter(Boolean).join(' ') : `${capitalise(product)} is not in this image.`;
    const queues = shape.layout === 'two-boards' ? TWO_QUEUES : null;
    const notWorn = post.choice.intimate && slide.toont_product ? NOT_WORN : null;
    draft.add('subject', this.name, [intro, kind, `Scene: ${slide.beeldprompt.trim()}`, queues, shot, shows, notWorn, audience].filter(Boolean).join(' '));

    if (input.avatar && shape.usesShot && Object.keys(input.avatar.attributes).length > 0) {
      draft.add('subject', this.name, `The person: ${describePerson(input.avatar, presets, provider, draft).trim()}.`);
    }

    // Slide 1's image: edited (same room) or as the same person. The placeholder is replaced once slide 1 is done.
    if (post.index > 0 && post.slideOneRef && shape.chain !== 'none') {
      if (shape.chain === 'edit' && supportsReferenceRole(model, 'EDIT_SOURCE')) {
        draft.addReference({ role: 'EDIT_SOURCE', imageId: post.slideOneRef });
        draft.add(
          'references',
          this.name,
          'Edit the first image: keep exactly the same room, objects, camera angle, framing and light, as an ordinary phone photo; only change what the scene describes (the problem is now solved with the product).',
        );
      } else if (shape.chain === 'edit') {
        draft.add('references', this.name, 'Same room, camera angle and light as the previous slide.');
      } else if (supportsReferenceRole(model, 'AVATAR_IDENTITY_REFERENCE') && model.maxReferenceImages > 1) {
        draft.addReference({ role: 'AVATAR_IDENTITY_REFERENCE', imageId: post.slideOneRef });
        draft.add('references', this.name, 'The person is the same individual as in the identity reference: same face, hair and skin tone.');
      }
    }

    const spot = postTextSpot(post);
    const realPhoto = kind === REAL_PHOTO;
    // How the photo was taken (a selfie, a flat lay…), ordinary people, and the season: real photos look like creators' posts.
    const capture = postCapture(post, spot);
    if (realPhoto || shape.image === 'meme') {
      // The post's own ordinary person (seeded per post), unless a saved avatar decides who it is.
      const someone = !input.avatar && (shot !== null || PERSON_IN_SCENE.test(slide.beeldprompt));
      // The full person (gender, hairstyle, beard) on every slide of a post whose shot is a person: slides 2–3
      // copy slide 1's face, so a neutral slide 1 lost the hairstyle. Display posts name only neutral traits.
      const person = someone ? `The main person is ${describePostPerson(postPerson(post), wearer(post.choice))}, with an ordinary, natural face.` : null;
      draft.add('scene', this.name, [capture ? CAPTURE_LINE[capture] : null, EVERYDAY_PEOPLE, person, post.season ? SEASON[post.season] : null].filter(Boolean).join(' '));
    }
    draft.add('composition', this.name, spot ? COMPOSITION[spot] : SPACE[shape.layout]);
    draft.add('text', this.name, `${NO_TEXT} ${safeLine(ratio)}`);
    draft.addNegative('text, letters, captions, watermark, logos, badges, buttons, arrows, icons, graphic panels, speech bubbles, signs with words');
    if (!slide.toont_product) draft.addNegative(`${product}, product packaging`);
    if (shape.image === 'meme') draft.addNegative('celebrity, famous person, cartoon character, mascot');
    if (realPhoto) draft.addNegative('studio lighting, stock photo, beauty retouching, airbrushed skin, fashion model pose');
    if (notWorn) draft.addNegative('person wearing the product, underwear model, swimwear model, lingerie on a body');
  }
}

/** The copy for Ellie's editor; null for slides the editor leaves alone. */
export function postOverlay(post: NonNullable<PromptInput['post']>, offer: OverlayText): PostOverlay | null {
  const shape = postSlideShapes(post.choice.templateId, post.choice.slideCount)[post.index];
  const slide = post.plan.slides[post.index];
  if (!shape || !slide) return null;
  const base: PostOverlay = {
    templateId: post.choice.templateId,
    layout: shape.layout,
    texts: shape.layout === 'chat' ? [] : slide.tekst,
    ...(slide.iconen?.length ? { icons: slide.iconen } : {}),
    ...(slide.oproep ? { cta: slide.oproep } : {}),
    swipeArrow: Boolean(shape.swipeArrow),
    ...(shape.layout === 'corner-label' && withoutPrices(offer) ? { offer: withoutPrices(offer)! } : {}),
    ...(postTextSpot(post) ? { spot: postTextSpot(post)! } : {}),
    language: post.language,
  };
  if (shape.layout !== 'chat') return base;
  const rng = seeded(`${post.seed}:chat`);
  const names = CONTACT_NAMES[post.language] ?? CONTACT_NAMES.nl!;
  const messages = slide.tekst.map(parseChatLine).filter((m): m is PostChatMessage => m !== null);
  const hour = 8 + Math.floor(rng() * 14);
  const minute = Math.floor(rng() * 60);
  return {
    ...base,
    chat: {
      messages,
      contactName: names[Math.floor(rng() * names.length)]!,
      theme: rng() < 0.5 ? 'light' : 'dark',
      time: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
      battery: 12 + Math.floor(rng() * 80),
    },
  };
}

/**
 * Only the parts of an offer that don't name an amount (bundle, free shipping): posts never show a
 * price or discount, because TikTok Shop prices change and a wrong one is a false price claim.
 */
function withoutPrices(offer: OverlayText): OverlayText | null {
  const kept: OverlayText = { ...(offer.bundle ? { bundle: offer.bundle } : {}), ...(offer.shipping ? { shipping: offer.shipping } : {}) };
  return Object.keys(kept).length > 0 ? kept : null;
}

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Small seeded PRNG (FNV-1a + mulberry32): the same post always gets the same chat name and theme. */
function seeded(seed: string): () => number {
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
