import { ValidationError } from '@ellie/core';
import type { LayerContext, PromptDraft, PromptLayer } from '../prompt-draft';
import { addAppealFor } from './appeal';
import { describePerson } from './person';

/** What the image is of: the product, optionally held by a person — or, for avatars, the person alone. */
export class SubjectLayer implements PromptLayer {
  readonly name = 'subject';

  apply(context: LayerContext, draft: PromptDraft): void {
    const { input, template, presets, provider } = context;
    if (template.subject === 'avatar-portrait') {
      const person = describePerson(input.avatar ?? null, presets, provider, draft);
      draft.add(
        'subject',
        this.name,
        `A professional identity portrait of ${person}, from mid-chest up, facing the camera with a natural, relaxed expression, photographed like a high-end beauty or fashion headshot with soft, flattering light. ` +
          'This image is the reference for this exact person in future photos: show the face clearly and sharply, both eyes visible, hair away from the face, on a plain light-grey seamless background.',
      );
      if (input.avatar?.kind === 'self') addSelfIdentity(context, draft, this.name);
      addAppealFor(draft, this.name, input.avatar);
      return;
    }
    if (input.custom) return; // CustomTemplateLayer: the user's own prompt describes the image
    if (!input.product || template.subject === 'carousel-slide' || template.subject === 'chat-screenshot' || template.subject === 'post-slide') return; // CarouselSlideLayer, ChatScreenLayer, PostSlideLayer
    const product = `the ${input.product.brand} ${input.product.name}`;
    if (template.subject === 'product-only') {
      draft.add('subject', this.name, `A commercial product photo for a TikTok Shop listing, showing ${product} as the hero of the image.`);
    } else {
      const person = describePerson(input.avatar ?? null, presets, provider, draft);
      draft.add('subject', this.name, `A social-media photo for a TikTok Shop listing. It shows ${person}, posing with ${product}.`);
      addAppealFor(draft, this.name, input.avatar);
    }
    if (input.product.description) {
      draft.add('subject', this.name, `About the product: ${input.product.description}`);
    }
  }
}

/**
 * The self portrait is made FROM the user's photos: as many as the model takes (main photo first),
 * all as identity references. Self avatars only run on models that support that role.
 */
function addSelfIdentity({ input, model }: LayerContext, draft: PromptDraft, layer: string): void {
  if (!model.referenceRoles.includes('AVATAR_IDENTITY_REFERENCE')) {
    throw new ValidationError('Your own avatar needs a model that can keep your face. Choose another model.');
  }
  const photos = (input.avatar?.identityPhotoIds ?? []).slice(0, model.maxReferenceImages);
  if (photos.length === 0) throw new ValidationError('Add photos of yourself first');
  for (const imageId of photos) draft.addReference({ role: 'AVATAR_IDENTITY_REFERENCE', imageId });
  draft.add(
    'consistency',
    layer,
    `The identity reference photos (${photos.length}) all show this one real person. Recreate exactly them: the same face, facial features and proportions, eyes, nose, mouth, skin tone, hair and body shape. Do not blend in anyone else or change their identity.`,
  );
}
