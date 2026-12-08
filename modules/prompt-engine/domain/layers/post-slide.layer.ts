import { supportsReferenceRole } from '@ellie/mod-models/contracts';
import {
  parseChatLine,
  postSlideShapes,
  type OverlayText,
  type PostChatMessage,
  type PostImageKind,
  type PostLayout,
  type PostOverlay,
  type ProductShot,
  type PromptInput,
} from '../../contracts';
import type { LayerContext, PromptDraft, PromptLayer } from '../prompt-draft';
import { describePerson } from './person';

const IMAGE_KIND: Record<PostImageKind, string> = {
  photo: 'A candid photo that looks taken with a phone: warm natural light, a real home or a real street, not a studio, not overly polished.',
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

/** Where Ellie's editor will put the text: the image keeps that part calm. */
const SPACE: Record<Exclude<PostLayout, 'chat'>, string> = {
  'caption-bottom': 'Text is added later in the lower third: keep that area calm, with faces and the product above it.',
  'caption-center': 'Text is added later across the middle: keep the subject slightly above or below the centre, with calm background around it.',
  'caption-outline': 'Text is added later in the calm part of the image: leave some plain background (wall, floor, sky) beside the subject.',
  'top-outline': 'Text is added later at the top: keep the top quarter calm, the product in the middle.',
  'yellow-caps': 'Big text is added later in the lower middle: frame the face in the upper half of the image.',
  'two-boards': 'Above each booth hangs a large blank sign in a plain colour, with no letters on it (text is added later). The left booth is on the left half, the right booth on the right half.',
  'ad-benefits': 'Short benefit texts are added later on one side: keep a calm, plain area along the left side.',
  'corner-label': 'A small label is added later in the top-left corner: keep that corner calm.',
  'collage-labels': 'Short labels are added later on each photo: keep a calm strip at the bottom of each panel.',
};

const NO_TEXT =
  'The image has NO text, letters, numbers, captions, labels, signs with words, logos, badges, buttons, arrows, icons or graphic panels anywhere (text printed on the product itself stays exactly as it is).';

const SAFE = 'Keep faces and the product out of the bottom fifth of the frame, where the app shows its caption.';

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

    if (shape.layout === 'chat') {
      draft.add('subject', this.name, 'A chat screen drawn by Ellie (no image model).');
      return;
    }

    const product = `the ${input.product.brand} ${input.product.name}`.replace(/\s+/g, ' ');
    const intro = `Slide ${post.index + 1} of a ${shapes.length}-slide TikTok Shop photo carousel (9:16).`;
    const kind = shape.image === 'collage' && slide.tekst.length < 3 ? IMAGE_KIND.photo : IMAGE_KIND[shape.image];
    const shot = shape.usesShot && slide.toont_product && !input.avatar ? SHOT[post.choice.productShot] : null;
    const shows = slide.toont_product ? `${capitalise(product)} is clearly visible and looks exactly like the product photos.` : `${capitalise(product)} is not in this image.`;
    draft.add('subject', this.name, [intro, kind, `Scene: ${slide.beeldprompt.trim()}`, shot, shows].filter(Boolean).join(' '));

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

    draft.add('text', this.name, `${SPACE[shape.layout]} ${NO_TEXT} ${SAFE}`);
    draft.addNegative('text, letters, captions, watermark, logos, badges, buttons, arrows, icons, graphic panels, speech bubbles, signs with words');
    if (!slide.toont_product) draft.addNegative(`${product}, product packaging`);
    if (shape.image === 'meme') draft.addNegative('celebrity, famous person, cartoon character, mascot');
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
    ...(shape.layout === 'corner-label' && Object.keys(offer).length > 0 ? { offer } : {}),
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
