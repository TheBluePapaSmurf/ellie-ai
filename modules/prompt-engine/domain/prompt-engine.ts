import { ValidationError } from '@ellie/core';
import { providerParams, type ModelProvider } from '@ellie/mod-models/contracts';
import type { PromptPreset } from '@ellie/mod-prompt-library/contracts';
import { ENGINE_VERSION, TextSettings, chatPhotoMessage, type PromptBuilder, type PromptInput, type PromptSpec, type RevisionInput } from '../contracts';
import { OpenAIPromptFormatter, type PromptFormatter } from './formatters';
import { BriefLayer } from './layers/brief.layer';
import { CarouselSlideLayer, slideOverlay } from './layers/carousel-slide.layer';
import { ChatScreenLayer } from './layers/chat-screen.layer';
import { CustomTemplateLayer } from './layers/custom-template.layer';
import { PostSlideLayer, postOverlay } from './layers/post-slide.layer';
import { AvatarConsistencyLayer, ProductConsistencyLayer } from './layers/consistency.layers';
import { SafeAreaLayer } from './layers/safe-area.layer';
import { ArtDirectionLayer, CompositionLayer, SceneLayer } from './layers/scene.layers';
import { SubjectLayer } from './layers/subject.layer';
import { TextLayer } from './layers/text.layer';
import { ContentRulesLayer, NegativePromptLayer, VariationLayer } from './layers/variation-negative.layers';
import { PresetIndex } from './preset-index';
import { PromptDraft, type LayerContext, type PromptLayer } from './prompt-draft';
import { revisePromptSpec } from './revision';
import { autoCategories, resolveScene } from './scene';
import { resolveOffer, resolveTextContent } from './text-content';

export const DEFAULT_LAYERS: readonly PromptLayer[] = [
  new SubjectLayer(),
  new CustomTemplateLayer(),
  new CarouselSlideLayer(),
  new ChatScreenLayer(),
  new PostSlideLayer(),
  new ProductConsistencyLayer(),
  new AvatarConsistencyLayer(),
  new CompositionLayer(),
  new SceneLayer(),
  new ArtDirectionLayer(),
  new BriefLayer(),
  new SafeAreaLayer(),
  new TextLayer(),
  new VariationLayer(),
  new ContentRulesLayer(),
  new NegativePromptLayer(),
];

/** Daily Drops with a user's own template: their prompt, the reference photos and the content rules, nothing else. */
const PROMPT_ONLY_LAYERS = new Set(['custom-template', 'product-consistency', 'avatar-consistency', 'content-rules']);

export const DEFAULT_FORMATTERS: readonly PromptFormatter[] = [new OpenAIPromptFormatter()];

/**
 * The Prompt Engine. Pure and deterministic: same input + same presets ⇒ same PromptSpec.
 * New behaviour = a new layer; new provider = a new formatter. Templates stay declarative.
 */
export class PromptEngine implements PromptBuilder {
  private readonly formatters: Map<ModelProvider, PromptFormatter>;

  constructor(
    private readonly layers: readonly PromptLayer[] = DEFAULT_LAYERS,
    formatters: readonly PromptFormatter[] = DEFAULT_FORMATTERS,
  ) {
    this.formatters = new Map(formatters.map((f) => [f.provider, f]));
  }

  build(input: PromptInput, presets: readonly PromptPreset[]): PromptSpec {
    const text = TextSettings.safeParse(input.text);
    if (!text.success) throw new ValidationError(text.error.issues[0]?.message ?? 'Invalid text settings');
    if (input.template.subject === 'avatar-portrait') {
      if (!input.avatar) throw new ValidationError('An avatar portrait needs avatar attributes');
    } else if (!input.product) {
      throw new ValidationError('Choose a product');
    }
    if ((input.template.subject === 'carousel-slide') !== Boolean(input.slide)) {
      throw new ValidationError('Carousel slides need the carousel template and a slide plan');
    }
    if ((input.template.subject === 'chat-screenshot') !== Boolean(input.chat)) {
      throw new ValidationError('A chat screenshot needs the chat template and a conversation');
    }
    if ((input.template.subject === 'post-slide') !== Boolean(input.post)) {
      throw new ValidationError('A post slide needs the post-slide template and a post plan');
    }
    if (input.custom && input.template.subject !== 'product-only' && input.template.subject !== 'person-with-product') {
      throw new ValidationError('Your own template makes single product images');
    }
    if (input.avatar && !input.template.acceptsAvatar) {
      throw new ValidationError(`The ${input.template.name} template doesn't use an avatar`);
    }

    const formatter = this.formatters.get(input.model.provider);
    if (!formatter) throw new ValidationError(`No prompt formatter for provider '${input.model.provider}'`);

    // Carousel slides and chats lay out their own copy (text settings are ignored); only their price offer is resolved here.
    const price = input.product?.priceCents ?? null;
    const texts = input.slide
      ? input.slide.offer
        ? resolveOffer(input.slide.offer, price, input.slide.plan.language)
        : {}
      : input.chat
        ? input.chat.offer
          ? resolveOffer(input.chat.offer, price, input.chat.script.language)
          : {}
        : input.post
          ? input.post.offer
            ? resolveOffer(input.post.offer, price, input.post.language)
            : {}
          : resolveTextContent(text.data, price);
    const promptOnly = Boolean(input.custom?.promptOnly);
    const resolved = resolveScene(input.template, input.overrides, input.variation);
    // Prompt only: linked scene presets are Ellie's prompt text too, so none are applied.
    const { scene, varied } = promptOnly ? { scene: {}, varied: [] as typeof resolved.varied } : resolved;
    // A user's own template: what isn't linked or chosen is up to their prompt, not Ellie's art direction.
    const auto = input.custom ? [] : autoCategories(input.template, scene);
    const context: LayerContext = {
      input: { ...input, text: text.data },
      template: input.template,
      model: input.model,
      provider: input.model.provider,
      presets: new PresetIndex(presets),
      scene,
      varied,
      auto,
      texts,
    };

    const draft = new PromptDraft(context.provider);
    for (const layer of this.layers) if (!promptOnly || PROMPT_ONLY_LAYERS.has(layer.name)) layer.apply(context, draft);
    const formatted = formatter.format(draft);

    return {
      positive: formatted.positive,
      negative: formatted.negative,
      references: draft.references,
      params: { ...providerParams(input.model.params), aspectRatio: input.aspectRatio, quality: input.quality },
      engineVersion: ENGINE_VERSION,
      templateId: input.template.id,
      templateVersion: input.template.version,
      scene,
      ...(auto.length > 0 ? { autoScene: auto } : {}),
      presetVersions: draft.presetVersions,
      layerTrace: [...draft.trace, `format:${formatter.provider}`],
      ...(input.product?.brandStyle ? { brandPalette: input.product.brandStyle.palette } : {}),
      ...(text.data.mode === 'overlay' && Object.keys(texts).length > 0 ? { overlayText: texts } : {}),
      ...(input.slide?.textMode === 'overlay' ? { slideOverlay: slideOverlay(input.slide.role, input.slide.plan, texts) } : {}),
      ...(input.post ? postSpec(input.post, texts) : {}),
    };
  }

  revise(source: PromptSpec, revision: RevisionInput, model: Parameters<PromptBuilder['revise']>[2]): PromptSpec {
    return revisePromptSpec(source, revision, model);
  }
}

/** Post slides: the editor's copy, and whether Ellie draws the whole slide herself (chats without a photo). */
function postSpec(post: NonNullable<PromptInput['post']>, texts: PromptSpec['overlayText']): Pick<PromptSpec, 'postOverlay' | 'rendered'> {
  const overlay = postOverlay(post, texts ?? {});
  if (!overlay) return {};
  // A chat with a photo attachment needs the image model for that photo; otherwise Ellie draws it all.
  const drawnByEllie = overlay.layout === 'chat' && !chatPhotoMessage(overlay.chat?.messages);
  return { postOverlay: overlay, ...(drawnByEllie ? { rendered: 'chat' as const } : {}) };
}
