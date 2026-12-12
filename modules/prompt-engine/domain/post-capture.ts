import { postSlideShapes, type PostTextSpot, type PromptInput } from '../contracts';

type Post = NonNullable<PromptInput['post']>;

/**
 * How a real photo slide was "taken": the shot types TikTok Shop creators actually post
 * (docs/research/daily-image-quality-plan.md, phase 3). The code picks one per slide, seeded per
 * post and slide, among the types that fit what the slide shows and where its text goes
 * (`postTextSpot`), so the camera never fights the planned empty part.
 *
 * Only for photo slides that slide 1 doesn't fix: an edited slide keeps slide 1's camera, and
 * memes, ads, cartoons, collages and chats have their own look.
 */
export const POST_CAPTURES = ['selfie', 'mirror', 'friend', 'over-shoulder', 'in-hand', 'table', 'flat-lay'] as const;
export type PostCapture = (typeof POST_CAPTURES)[number];

/** Concrete camera wording per type (English, for the image model). */
export const CAPTURE_LINE: Record<PostCapture, string> = {
  selfie: 'Shot as a close selfie with the phone front camera at arm’s length: slight wide-angle distortion, the face sharp, the room softly behind.',
  mirror: 'Shot as a mirror selfie: the person stands in front of a bedroom or hallway mirror holding a plain phone, the whole outfit visible, an ordinary lived-in room around them.',
  friend: 'Shot by a friend with a phone at chest height, half body, a natural unposed moment, as if the person was just told to look up.',
  'over-shoulder': 'Shot from just behind and beside the person’s shoulder, looking at what they hold or use, their face partly turned away or in soft profile.',
  'in-hand': 'Shot point-of-view: the product held in one hand in front of the phone camera, the room softly blurred behind it, a real hand with natural nails.',
  table: 'Shot on an ordinary table or counter at home from slightly above at an angle, with a few everyday things around the product (a mug, keys, a plant), daylight from a window.',
  'flat-lay': 'Shot straight from above as a flat lay on a bed sheet or wooden table, the product in the middle with a couple of everyday items around it, soft daylight.',
};

/** The realism every real photo slide gets (the glossy stock look was the most common fault). */
export const REAL_PHOTO =
  'A real phone photo, not a studio shoot and not a stock photo: natural skin texture with pores, a little grain, mixed indoor or daylight light, slightly imperfect framing, no beauty retouching.';

/** People look like the creators who post these, not like models. */
export const EVERYDAY_PEOPLE =
  'People look like ordinary people, attractive in an everyday way: natural hair, casual everyday clothes, real skin, relaxed expressions, never a model pose.';

/** Who is on a slide decides which camera fits. */
type Subject = 'person-with-product' | 'product-alone' | 'person';

const FITS: Record<Subject, Record<PostTextSpot, readonly PostCapture[]>> = {
  // Under the chin needs a close framing; a side needs the person in one half; the top needs headroom.
  'person-with-product': {
    'under-chin': ['selfie'],
    left: ['friend', 'mirror', 'over-shoulder'],
    right: ['friend', 'mirror', 'over-shoulder'],
    top: ['friend', 'mirror'],
    bottom: ['selfie', 'friend'],
  },
  'product-alone': {
    'under-chin': ['in-hand'],
    left: ['table', 'in-hand'],
    right: ['table', 'in-hand'],
    top: ['table', 'table', 'in-hand', 'flat-lay'],
    bottom: ['table', 'in-hand', 'flat-lay'],
  },
  // A hook or problem slide with someone in it but not the product.
  person: {
    'under-chin': ['selfie'],
    left: ['friend'],
    right: ['friend'],
    top: ['friend', 'selfie'],
    bottom: ['selfie', 'friend'],
  },
};

/**
 * The capture type of a slide, or null when the slide keeps its own look (not a photo, an edit of
 * slide 1, a fixed-place layout without a spot, or a product slide whose scene the planner set).
 */
export function postCapture(post: Post, spot: PostTextSpot | null): PostCapture | null {
  const shape = postSlideShapes(post.choice.templateId, post.choice.slideCount)[post.index];
  const slide = post.plan.slides[post.index];
  if (!shape || !slide || !spot) return null;
  if (shape.image !== 'photo' && !(shape.image === 'collage' && slide.tekst.length < 3)) return null;
  if (post.index > 0 && shape.chain === 'edit') return null;
  const subject = subjectOf(post, shape.usesShot, slide.toont_product, slide.beeldprompt);
  if (!subject) return null;
  const options = FITS[subject][spot];
  return options[Math.floor(seeded(`${post.seed}:capture:${post.index}`)() * options.length)]!;
}

/** The planner's scene (English) has someone in it. */
export const PERSON_IN_SCENE = /\b(woman|women|man|men|girl|guy|boy|person|people|she|he|her|his|friend|someone|couple|mom|mother|dad|father|sister|brother|girlfriend|boyfriend|wife|husband)\b/i;

function subjectOf(post: Post, usesShot: boolean | undefined, showsProduct: boolean, scene: string): Subject | null {
  if (!showsProduct) return PERSON_IN_SCENE.test(scene) ? 'person' : null;
  if (!usesShot) return null; // the planner's scene decides who is in it
  return post.choice.productShot === 'display' ? 'product-alone' : 'person-with-product';
}

/** FNV-1a + mulberry32 (same as the spot and chat seeds): stable per post and slide. */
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
