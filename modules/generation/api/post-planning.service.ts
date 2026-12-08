import { Inject, Injectable, Optional } from '@nestjs/common';
import type { TextModelRegistry } from '@ellie/ai-providers';
import type { DbClient } from '@ellie/db';
import { MODEL_SOURCE, type ModelSource } from '@ellie/mod-models/contracts';
import { POST_PLANNER, type PostPlanner } from '@ellie/mod-prompt-engine/contracts';
import { PRESET_SOURCE, type PresetSource } from '@ellie/mod-prompt-library/contracts';
import { PRODUCT_NAMES, PRODUCT_READER, type ProductNames, type ProductReader } from '@ellie/mod-products/contracts';
import { DB, STORAGE, TEXT_MODELS } from '@ellie/nest-kit';
import type { StoragePort } from '@ellie/storage';
import { AVATAR_SOURCE, type AvatarSource } from '../contracts';
import { PostPlanning } from '../server/post-planning';

/** The API's PostPlanning (Nest DI). The rules live in server/post-planning.ts. */
@Injectable()
export class PostPlanningService extends PostPlanning {
  constructor(
    @Inject(DB) db: DbClient,
    @Inject(PRODUCT_READER) products: ProductReader,
    @Inject(MODEL_SOURCE) models: ModelSource,
    @Inject(POST_PLANNER) planner: PostPlanner,
    @Inject(TEXT_MODELS) textModels: TextModelRegistry,
    @Inject(STORAGE) storage: StoragePort,
    @Inject(PRESET_SOURCE) presets: PresetSource,
    @Optional() @Inject(AVATAR_SOURCE) avatars?: AvatarSource,
    @Optional() @Inject(PRODUCT_NAMES) names?: ProductNames,
  ) {
    super(db, products, models, planner, textModels, storage, presets, avatars, names);
  }
}
