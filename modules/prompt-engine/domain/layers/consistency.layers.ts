import { postChatPhoto, postSlideShapes, type PromptInput } from '../../contracts';
import type { LayerContext, PromptDraft, PromptLayer } from '../prompt-draft';

/** Post slides show the saved avatar only where the template puts a person with the product. */
function postSlideHasPerson(post: NonNullable<PromptInput['post']>): boolean {
  return Boolean(postSlideShapes(post.choice.templateId, post.choice.slideCount)[post.index]?.usesShot);
}

/**
 * Reference images first claim avatar identity, then products fill what the model allows. Identity:
 * the avatar portrait; for the user's own avatar also up to 2 of their photos (better likeness),
 * always leaving at least one slot for the product.
 */
function identityReferences(context: LayerContext): string[] {
  const { input, template, model } = context;
  if (input.post && !postSlideHasPerson(input.post)) return [];
  const usable =
    (template.subject === 'person-with-product' || template.subject === 'carousel-slide' || template.subject === 'post-slide') &&
    input.avatar?.referenceImageId &&
    model.referenceRoles.includes('AVATAR_IDENTITY_REFERENCE') &&
    model.maxReferenceImages > 1;
  if (!usable) return [];
  const extra = input.avatar!.kind === 'self' ? (input.avatar!.identityPhotoIds ?? []).slice(0, 2) : [];
  return [input.avatar!.referenceImageId!, ...extra].slice(0, model.maxReferenceImages - 1);
}

/**
 * Product photos sent per image. A product may hold up to 9 (all of a TikTok Shop listing), but
 * provider cost grows with every input image and the credit prices were measured with at most 4:
 * the first 4 (cover first) are the product's references.
 */
export const MAX_PRODUCT_REFERENCES = 4;

/**
 * With a product look (a written visual description from all photos) only the cover goes along:
 * each extra product photo costs more input tokens than the whole description.
 */
export const MAX_PRODUCT_REFERENCES_WITH_LOOK = 1;

/** Keeps the product identical to the seller's real product. */
export class ProductConsistencyLayer implements PromptLayer {
  readonly name = 'product-consistency';

  apply(context: LayerContext, draft: PromptDraft): void {
    const { input, model } = context;
    if (!input.product) return;
    if (input.slide?.role === 'problem') return; // the problem slide never shows the product
    // Post slides without the product (a chat's photo attachment is always the product).
    if (input.post && !input.post.plan.slides[input.post.index]?.toont_product && !postChatPhoto(input.post)) return;
    const promptOnly = Boolean(input.custom?.promptOnly);
    // Prompt only: no written look goes along, so the product travels as photos (up to 4).
    const look = promptOnly ? null : input.product.look?.trim() || null;
    // Room left after references other layers already claimed (a post slide's slide-1 image) and the avatar's.
    const room = model.maxReferenceImages - draft.references.length - identityReferences(context).length;
    const wanted = look ? MAX_PRODUCT_REFERENCES_WITH_LOOK : MAX_PRODUCT_REFERENCES;
    const ids = input.product.referenceImageIds.slice(0, Math.max(0, Math.min(room, wanted)));
    for (const imageId of ids) draft.addReference({ role: 'PRODUCT_REFERENCE', imageId });
    if (promptOnly) return; // Daily Drops with an own template: the photos, no words of Ellie's

    if (look) {
      draft.add('consistency', this.name, `What the product looks like (from all of the seller's photos): ${look}`);
      draft.add(
        'consistency',
        this.name,
        ids.length > 0
          ? 'The product must match the product reference photo and this description exactly: same shape, proportions, colours, materials, label text and logo placement. Sides not visible in the photo follow the description. Do not redesign, rename or add anything to the product.'
          : 'The product must match this description exactly: same shape, proportions, colours, materials, label text and logo placement. Do not redesign, rename or add anything to the product.',
      );
    } else if (ids.length > 0) {
      draft.add(
        'consistency',
        this.name,
        'The product must match the product reference photos exactly: same shape, proportions, colours, materials, label text and logo placement. Do not redesign, rename or add anything to the product.',
      );
    } else {
      draft.add('consistency', this.name, 'Show the product accurately and realistically, without inventing extra features.');
    }
    draft.addNegative('changed product design, different label text, different logo');
  }
}

/** Keeps the same person across images: identity reference when supported, otherwise a fixed description. */
export class AvatarConsistencyLayer implements PromptLayer {
  readonly name = 'avatar-consistency';

  apply(context: LayerContext, draft: PromptDraft): void {
    const { input, template, presets, scene } = context;
    if (template.subject !== 'person-with-product' && template.subject !== 'carousel-slide' && template.subject !== 'post-slide') return;
    if (template.subject === 'post-slide' && (!input.avatar || !input.post || !postSlideHasPerson(input.post))) return; // the plan describes who is in a post slide

    const identity = identityReferences(context);
    if (identity.length > 0) {
      for (const imageId of identity) draft.addReference({ role: 'AVATAR_IDENTITY_REFERENCE', imageId });
      if (input.custom?.promptOnly) return; // the photo only: the user's prompt says the rest
      draft.add(
        'consistency',
        this.name,
        "The person must be the same individual as in the identity reference: same face, facial features, skin tone and hair. Do not change their identity.",
      );
    } else if (input.custom?.promptOnly) {
      return;
    } else if (input.avatar) {
      draft.add('consistency', this.name, 'Keep the person exactly as described; do not change their appearance.');
    }

    if (scene.poses) draft.usePreset('composition', this.name, presets.get('poses', scene.poses));
    draft.add(
      'consistency',
      this.name,
      // A user's own template decides what the person does with the product (hold, wear, use).
      input.slide?.role === 'problem' || input.custom ? 'Hands look natural with five fingers.' : 'Hands look natural with five fingers, holding the product with a realistic grip.',
    );
  }
}
