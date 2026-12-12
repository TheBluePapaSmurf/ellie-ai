import { postSlideShapes, type PostSlideShape, type PostTextSpot, type PromptInput } from '../contracts';

type Post = NonNullable<PromptInput['post']>;

/**
 * Where a post slide's text goes (`PostTextSpot`), decided before the image is made so the photo
 * can be composed with that part empty. Seeded per post and slide: the same plan always gets the
 * same spots. Null for layouts whose text has fixed places in the picture (signs, collage panels)
 * and for chats.
 *
 *   yellow-caps                 under the chin (the reaction face fills the upper half)
 *   top-outline                 the top (headroom above the head or product)
 *   ad-benefits                 the left half (product on the right)
 *   corner-label                the top (label and caption above the product)
 *   product alone on the slide  the top (product lower middle), now and then the bottom
 *   person with the product     under the chin, or the empty half beside them
 *   anything else               the top, the bottom or a side
 */
export function postTextSpot(post: Post): PostTextSpot | null {
  const shape = postSlideShapes(post.choice.templateId, post.choice.slideCount)[post.index];
  const slide = post.plan.slides[post.index];
  if (!shape || !slide) return null;
  switch (shape.layout) {
    case 'chat':
    case 'two-boards':
      return null;
    case 'collage-labels':
      // Three panels each carry their own label; a single photo is a normal caption slide.
      return slide.tekst.length >= 3 ? null : pick(post, ['top', 'top', 'bottom']);
    case 'yellow-caps':
      return 'under-chin';
    case 'top-outline':
    case 'corner-label':
      return 'top';
    case 'ad-benefits':
      return 'left';
    default:
      break;
  }
  if (productAlone(shape, slide.toont_product, post)) return pick(post, ['top', 'top', 'top', 'bottom']);
  if (personWithProduct(shape, slide.toont_product, post)) return pick(post, ['under-chin', 'under-chin', 'left', 'right']);
  return pick(post, ['top', 'top', 'bottom', 'left', 'right']);
}

/** The slide shows only the product (the post's shot is "display", or an ad image). */
function productAlone(shape: PostSlideShape, showsProduct: boolean, post: Post): boolean {
  if (!showsProduct) return false;
  return shape.image === 'ad' || (shape.usesShot && post.choice.productShot === 'display');
}

/** The slide shows a person holding, wearing or using the product (the post's shot). */
function personWithProduct(shape: PostSlideShape, showsProduct: boolean, post: Post): boolean {
  return showsProduct && shape.usesShot && post.choice.productShot !== 'display';
}

function pick(post: Post, options: readonly PostTextSpot[]): PostTextSpot {
  return options[Math.floor(seeded(`${post.seed}:spot:${post.index}`)() * options.length)]!;
}

/** FNV-1a + mulberry32 (same as the chat seeds): stable per post and slide. */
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
