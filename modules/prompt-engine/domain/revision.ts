import { ValidationError } from '@ellie/core';
import { supportsReferenceRole, type ModelSpec } from '@ellie/mod-models/contracts';
import { ENGINE_VERSION, MAX_REVISION_INSTRUCTION, type PromptReference, type PromptSpec, type RevisionInput } from '../contracts';
import { CONTENT_RULES_IMAGE, CONTENT_RULES_NEGATIVE } from './content-rules';

/**
 * "Adjust" / "Regenerate" a finished image. Pure: derives a new PromptSpec from the spec that
 * made the image.
 * - regenerate: the same prompt and references again (a new take from the model);
 * - adjust: the finished image goes in FIRST as EDIT_SOURCE with an edit instruction that keeps
 *   everything else as it is; the original product/person references stay after it, so the
 *   product doesn't drift while it is being edited.
 */
export function revisePromptSpec(
  source: PromptSpec,
  revision: RevisionInput,
  model: Pick<ModelSpec, 'displayName' | 'capabilities' | 'referenceRoles' | 'maxReferenceImages'>,
): PromptSpec {
  if (revision.mode === 'regenerate') {
    return { ...source, engineVersion: ENGINE_VERSION, layerTrace: [...source.layerTrace, 'revision:regenerate'] };
  }

  const instruction = revision.instruction.trim();
  if (!instruction) throw new ValidationError('Describe what should change');
  if (instruction.length > MAX_REVISION_INSTRUCTION) throw new ValidationError(`Keep the change under ${MAX_REVISION_INSTRUCTION} characters`);
  if (!supportsReferenceRole(model, 'EDIT_SOURCE')) throw new ValidationError(`${model.displayName} can’t adjust images. Use “Regenerate” instead.`);

  // A previous adjustment's source is replaced by the image being adjusted now.
  const keep = source.references.filter((ref) => ref.role !== 'EDIT_SOURCE').slice(0, Math.max(0, model.maxReferenceImages - 1));
  const references: PromptReference[] = [{ role: 'EDIT_SOURCE', imageId: revision.sourceImageId }, ...keep];

  return {
    ...source,
    positive: adjustPrompt(instruction, keep),
    // Images made before the rules existed get them too.
    negative: source.negative.includes(CONTENT_RULES_NEGATIVE) ? source.negative : [source.negative, CONTENT_RULES_NEGATIVE].filter(Boolean).join(', '),
    references,
    engineVersion: ENGINE_VERSION,
    layerTrace: [...source.layerTrace, 'revision:adjust'],
  };
}

function adjustPrompt(instruction: string, references: readonly PromptReference[]): string {
  const hasProduct = references.some((r) => r.role === 'PRODUCT_REFERENCE');
  const hasPerson = references.some((r) => r.role === 'AVATAR_IDENTITY_REFERENCE');
  const extra = [
    hasProduct ? 'reference photos of the product: keep the product exactly like them (shape, colours, label, logo and printed text)' : null,
    hasPerson ? 'reference photos of the person: keep their face and identity exactly the same' : null,
  ].filter(Boolean);
  return [
    'Edit the first image. It is a finished image; change only what is asked below.',
    `Change: ${instruction}`,
    'Keep everything else exactly as it is: the composition, framing, camera angle, lighting, colours, background, the person and the product, and every word of text on the image (same wording, spelling, font and position), unless the change asks for it.',
    extra.length > 0 ? `The other images are ${extra.join('; ')}. Do not copy their backgrounds or framing.` : null,
    'Do not add new text, captions, logos or watermarks. Return one image with the same aspect ratio as the first image.',
    CONTENT_RULES_IMAGE,
  ]
    .filter(Boolean)
    .join('\n');
}
