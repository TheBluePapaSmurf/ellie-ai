import { Inject, Injectable, Optional } from '@nestjs/common';
import type { TextModelRegistry } from '@ellie/ai-providers';
import { MODEL_SOURCE, type ModelSource } from '@ellie/mod-models/contracts';
import { CAROUSEL_PLANNER, type CarouselPlanner } from '@ellie/mod-prompt-engine/contracts';
import { PRESET_SOURCE, type PresetSource } from '@ellie/mod-prompt-library/contracts';
import { BRAND_STYLE_PROVIDER, PRODUCT_READER, type BrandStyleProvider, type ProductReader } from '@ellie/mod-products/contracts';
import { STORAGE, TEXT_MODELS } from '@ellie/nest-kit';
import type { StoragePort } from '@ellie/storage';
import { AVATAR_SOURCE, type AvatarSource } from '../contracts';
import { CarouselPlanning } from '../server/carousel-planning';

/** The API's CarouselPlanning (Nest DI). The rules live in server/carousel-planning.ts. */
@Injectable()
export class CarouselPlanningService extends CarouselPlanning {
  constructor(
    @Inject(PRODUCT_READER) products: ProductReader,
    @Inject(MODEL_SOURCE) models: ModelSource,
    @Inject(CAROUSEL_PLANNER) planner: CarouselPlanner,
    @Inject(TEXT_MODELS) textModels: TextModelRegistry,
    @Inject(STORAGE) storage: StoragePort,
    @Inject(PRESET_SOURCE) presets: PresetSource,
    @Optional() @Inject(AVATAR_SOURCE) avatars?: AvatarSource,
    @Optional() @Inject(BRAND_STYLE_PROVIDER) brandStyles?: BrandStyleProvider,
  ) {
    super(products, models, planner, textModels, storage, presets, avatars, brandStyles);
  }
}
