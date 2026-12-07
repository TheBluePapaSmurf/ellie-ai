import type { LayerContext, PromptDraft, PromptLayer } from '../prompt-draft';

/**
 * Reference images first claim avatar identity, then products fill what the model allows. Identity:
 * the avatar portrait; for the user's own avatar also up to 2 of their photos (better likeness),
 * always leaving at least one slot for the product.
 */
function identityReferences(context: LayerContext): string[] {
  const { input, template, model } = context;
  const usable =
    (template.subject === 'person-with-product' || template.subject === 'carousel-slide') &&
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

/** Keeps the product identical to the seller's real product. */
export class ProductConsistencyLayer implements PromptLayer {
  readonly name = 'product-consistency';

  apply(context: LayerContext, draft: PromptDraft): void {
    const { input, model } = context;
    if (!input.product) return;
    if (input.slide?.role === 'problem') return; // the problem slide never shows the product
    const room = model.maxReferenceImages - identityReferences(context).length;
    const ids = input.product.referenceImageIds.slice(0, Math.max(0, Math.min(room, MAX_PRODUCT_REFERENCES)));
    for (const imageId of ids) draft.addReference({ role: 'PRODUCT_REFERENCE', imageId });

    if (ids.length > 0) {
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
    if (template.subject !== 'person-with-product' && template.subject !== 'carousel-slide') return;

    const identity = identityReferences(context);
    if (identity.length > 0) {
      for (const imageId of identity) draft.addReference({ role: 'AVATAR_IDENTITY_REFERENCE', imageId });
      draft.add(
        'consistency',
        this.name,
        "The person must be the same individual as in the identity reference: same face, facial features, skin tone and hair. Do not change their identity.",
      );
    } else if (input.avatar) {
      draft.add('consistency', this.name, 'Keep the person exactly as described; do not change their appearance.');
    }

    if (scene.poses) draft.usePreset('composition', this.name, presets.get('poses', scene.poses));
    draft.add(
      'consistency',
      this.name,
      input.slide?.role === 'problem' ? 'Hands look natural with five fingers.' : 'Hands look natural with five fingers, holding the product with a realistic grip.',
    );
  }
}
