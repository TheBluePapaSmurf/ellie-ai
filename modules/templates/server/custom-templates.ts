import { NotFoundError, ValidationError, newId } from '@ellie/core';
import type { DbClient, Prisma } from '@ellie/db';
import { SCENE_CATEGORIES, type PresetSource, type PromptPreset, type SceneCategory } from '@ellie/mod-prompt-library/contracts';
import { z } from 'zod';
import {
  CUSTOM_TEMPLATE_LIMITS,
  CustomTemplateFormat,
  DEFAULT_TEMPLATE_COPY,
  SceneLinks,
  TemplateCopy,
  TemplateSlide,
  isCommercialEventKey,
  customTemplateConfig,
  customTemplateId,
  customTemplateRowId,
  customTemplateRules,
  usesPerson,
  type CustomTemplateDto,
  type CustomTemplateForGeneration,
  type CustomTemplateSource,
  type CustomTemplateSummary,
  type SaveCustomTemplateInput,
  type SceneLinks as SceneLinksValue,
  type TemplateDto,
} from '../contracts';

interface Row {
  id: string;
  name: string;
  description: string;
  format: string;
  positivePrompt: string;
  slides: unknown;
  copy: unknown;
  negativePrompt: string;
  scene: unknown;
  productIds: unknown;
  events: string[];
  eventLeadDays: number | null;
  aspectRatio: string;
  standardNegatives: boolean;
  safeArea: boolean;
  revision: number;
  createdAt: Date;
  updatedAt: Date;
}

const SELECT = {
  id: true,
  name: true,
  description: true,
  format: true,
  positivePrompt: true,
  slides: true,
  copy: true,
  negativePrompt: true,
  scene: true,
  productIds: true,
  events: true,
  eventLeadDays: true,
  aspectRatio: true,
  standardNegatives: true,
  safeArea: true,
  revision: true,
  createdAt: true,
  updatedAt: true,
} as const;

/**
 * Columns kept for old rows: `person` is derived from the prompt on every save (`usesPerson`),
 * `text` is always "no text from Ellie" (the prompt carries its own words).
 */
const NO_TEXT = { modes: ['none'], headline: false, cta: false, offer: false };

function toDto(row: Row): CustomTemplateDto {
  const scene = SceneLinks.safeParse(row.scene);
  const slides = z.array(TemplateSlide).safeParse(row.slides);
  const copy = TemplateCopy.safeParse(row.copy);
  // null = an old "every product" template: [] until its owner picks products (rules treat it as every product).
  const productIds = Array.isArray(row.productIds) ? row.productIds.filter((id): id is string => typeof id === 'string') : [];
  return {
    id: row.id,
    templateId: customTemplateId(row.id),
    revision: row.revision,
    name: row.name,
    description: row.description,
    format: CustomTemplateFormat.catch('image').parse(row.format),
    positivePrompt: row.positivePrompt,
    slides: slides.success ? slides.data : [],
    copy: copy.success ? copy.data : DEFAULT_TEMPLATE_COPY,
    negativePrompt: row.negativePrompt,
    scene: scene.success ? scene.data : {},
    productIds,
    // An event key no longer in the list drops out quietly.
    events: row.events.filter(isCommercialEventKey),
    eventLeadDays: row.eventLeadDays,
    aspectRatio: row.aspectRatio,
    standardNegatives: row.standardNegatives,
    safeArea: row.safeArea,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Links whose presets still exist (a preset an admin switched off quietly drops out). */
function liveScene(scene: SceneLinksValue, presets: readonly PromptPreset[]): SceneLinksValue {
  const live: SceneLinksValue = {};
  for (const category of SCENE_CATEGORIES) {
    const link = scene[category];
    if (!link) continue;
    const allowed = link.allowed.filter((key) => presets.some((p) => p.category === category && p.key === key));
    if (allowed.length === 0) continue;
    live[category] = { allowed, default: link.default && allowed.includes(link.default) ? link.default : null };
  }
  return live;
}

/**
 * A user's own templates: saved, listed for the Studio and handed to generation. Every read and
 * write is scoped to the owner.
 */
export class CustomTemplates implements CustomTemplateSource {
  constructor(
    private readonly db: DbClient,
    private readonly presets: PresetSource,
  ) {}

  async list(userId: string): Promise<CustomTemplateDto[]> {
    const rows = await this.db.customTemplate.findMany({
      where: { userId, deletedAt: null },
      orderBy: { createdAt: 'desc' },
      take: CUSTOM_TEMPLATE_LIMITS.perUser,
      select: SELECT,
    });
    return rows.map(toDto);
  }

  async get(userId: string, id: string): Promise<CustomTemplateDto> {
    const row = await this.db.customTemplate.findFirst({ where: { id, userId, deletedAt: null }, select: SELECT });
    if (!row) throw new NotFoundError('Template', id);
    return toDto(row);
  }

  /** The user's image templates as the Studio lists them: config + rules, never the prompt text. Carousels are tested on their own page. */
  async forStudio(userId: string): Promise<TemplateDto[]> {
    const [templates, presets] = await Promise.all([this.list(userId), this.presets.all()]);
    return templates.filter((t) => t.format === 'image').map((template) => {
      const live = { ...template, scene: liveScene(template.scene, presets) };
      return { ...customTemplateConfig(live), previewUrl: null, custom: customTemplateRules(live) };
    });
  }

  async create(userId: string, input: SaveCustomTemplateInput): Promise<CustomTemplateDto> {
    await this.assertPresetsExist(input);
    const count = await this.db.customTemplate.count({ where: { userId, deletedAt: null } });
    if (count >= CUSTOM_TEMPLATE_LIMITS.perUser) throw new ValidationError(`You can keep ${CUSTOM_TEMPLATE_LIMITS.perUser} templates. Delete one first.`);
    const row = await this.db.customTemplate.create({ data: { id: newId(), userId, ...toData(input) }, select: SELECT });
    return toDto(row);
  }

  async update(userId: string, id: string, input: SaveCustomTemplateInput): Promise<CustomTemplateDto> {
    await this.assertPresetsExist(input);
    // Scoped to the owner in the WHERE, so someone else's id is simply "not found".
    const { count } = await this.db.customTemplate.updateMany({ where: { id, userId, deletedAt: null }, data: { ...toData(input), revision: { increment: 1 } } });
    if (count === 0) throw new NotFoundError('Template', id);
    return this.get(userId, id);
  }

  async remove(userId: string, id: string): Promise<void> {
    const { count } = await this.db.customTemplate.updateMany({ where: { id, userId, deletedAt: null }, data: { deletedAt: new Date() } });
    if (count === 0) throw new NotFoundError('Template', id);
  }

  async getForGeneration(userId: string, templateId: string): Promise<CustomTemplateForGeneration | null> {
    const id = customTemplateRowId(templateId);
    if (!id) return null;
    const [row, presets] = await Promise.all([
      this.db.customTemplate.findFirst({ where: { id, userId, deletedAt: null }, select: SELECT }),
      this.presets.all(),
    ]);
    if (!row) return null;
    const template = toDto(row);
    const live = { ...template, scene: liveScene(template.scene, presets) };
    return {
      config: customTemplateConfig(live),
      prompt: { positive: template.positivePrompt, negative: template.negativePrompt, slides: template.slides.map((slide) => slide.prompt) },
      rules: customTemplateRules(live),
      safeArea: template.safeArea,
      copy: template.copy,
    };
  }

  async summaries(userId: string): Promise<CustomTemplateSummary[]> {
    const [templates, presets] = await Promise.all([this.list(userId), this.presets.all()]);
    return templates.map((template) => ({
      templateId: template.templateId,
      name: template.name,
      rules: customTemplateRules({ ...template, scene: liveScene(template.scene, presets) }),
      copy: template.copy,
    }));
  }

  private async assertPresetsExist(input: SaveCustomTemplateInput): Promise<void> {
    const presets = await this.presets.all();
    const has = (category: SceneCategory, key: string) => presets.some((p) => p.category === category && p.key === key);
    for (const category of SCENE_CATEGORIES) {
      const missing = input.scene[category]?.allowed.find((key) => !has(category, key));
      if (missing) throw new ValidationError(`Unknown ${category} option '${missing}'`);
    }
  }
}

function toData(input: SaveCustomTemplateInput) {
  return {
    name: input.name,
    description: input.description,
    format: input.format,
    positivePrompt: input.positivePrompt,
    slides: (input.format === 'carousel' ? input.slides : []) as object,
    copy: input.copy as object,
    negativePrompt: input.negativePrompt,
    person: usesPerson(input),
    scene: input.scene as object,
    text: NO_TEXT,
    productIds: [...new Set(input.productIds)] as Prisma.InputJsonValue,
    events: input.events,
    eventLeadDays: input.events.length > 0 ? input.eventLeadDays : null,
    aspectRatio: input.aspectRatio,
    standardNegatives: input.standardNegatives,
    safeArea: input.safeArea,
  };
}
