import type { LayerContext, PromptDraft, PromptLayer } from '../prompt-draft';

/** Reference images first claim avatar identity (1 slot), then products fill what the model allows. */
function identitySlotUsed(context: LayerContext): boolean {
  const { input, template, model } = context;
  return Boolean(
    (template.subject === 'person-with-product' || template.subject === 'carousel-slide') &&
      input.avatar?.referenceImageId &&
      model.referenceRoles.includes('AVATAR_IDENTITY_REFERENCE') &&
      model.maxReferenceImages > 1,
  );
}

/** Keeps the product identical to the seller's real product. */
export class ProductConsistencyLayer implements PromptLayer {
  readonly name = 'product-consistency';

  apply(context: LayerContext, draft: PromptDraft): void {
    const { input, model } = context;
    if (!input.product) return;
    if (input.slide?.role === 'problem') return; // the problem slide never shows the product
    const room = model.maxReferenceImages - (identitySlotUsed(context) ? 1 : 0);
    const ids = input.product.referenceImageIds.slice(0, Math.max(0, room));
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

    if (identitySlotUsed(context) && input.avatar?.referenceImageId) {
      draft.addReference({ role: 'AVATAR_IDENTITY_REFERENCE', imageId: input.avatar.referenceImageId });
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
