import { z } from 'zod';
import { SCENE_CATEGORIES, type SceneCategory } from '@ellie/mod-prompt-library/contracts';

/** The shape of a template: what every built-in template is, and what a user's own template becomes. */

/**
 * `carousel-slide`: one slide of a planned carousel; the slide role and plan come with the request.
 * `chat-screenshot`: a WhatsApp-style chat screenshot; the conversation comes with the request.
 * `post-slide`: one slide of a post template (2–3 slides); the plan and the slide come with the request.
 */
export const SubjectMode = z.enum(['product-only', 'person-with-product', 'avatar-portrait', 'carousel-slide', 'chat-screenshot', 'post-slide']);
export type SubjectMode = z.infer<typeof SubjectMode>;

const sceneShape = Object.fromEntries(SCENE_CATEGORIES.map((c) => [c, z.string().optional()])) as Record<
  SceneCategory,
  z.ZodOptional<z.ZodString>
>;
export const ScenePresetKeys = z.object(sceneShape);
export type ScenePresetKeys = Partial<Record<SceneCategory, string>>;

export const TemplateConfig = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  /** Semver; recorded with every generation for reproducibility. */
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
  name: z.string(),
  description: z.string(),
  subject: SubjectMode,
  /** Whether a saved avatar can be attached (person templates). */
  acceptsAvatar: z.boolean(),
  defaults: ScenePresetKeys,
  /** Categories the user may change in the Studio. One without a default is automatic: Ellie lets the model choose. */
  overridable: z.array(z.enum(SCENE_CATEGORIES)),
  /** Empty only for a custom template whose owner switched Ellie's general negatives off. */
  negativePresets: z.array(z.string()),
  /** Pools the engine draws from for image #2, #3… in a batch (categories the user didn't fix). */
  variation: z.partialRecord(z.enum(SCENE_CATEGORIES), z.array(z.string()).min(1)),
  recommendedAspectRatio: z.string(),
  sortOrder: z.number().int(),
  /** Shown in the Studio. Internal templates (e.g. the avatar portrait) are used by the system only. */
  listed: z.boolean(),
});
export type TemplateConfig = z.infer<typeof TemplateConfig>;
