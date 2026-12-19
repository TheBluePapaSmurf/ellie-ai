import { Inject, Injectable, Optional } from '@nestjs/common';
import { AI_COST_ESTIMATOR, type AiCostEstimator } from '@ellie/mod-ai-usage/contracts';
import type { DbClient } from '@ellie/db';
import { CREDIT_LEDGER, CREDIT_PRICER, type CreditLedger, type CreditPricer } from '@ellie/mod-credits/contracts';
import { MEDIA_ASSET_READER, type MediaAssetReader } from '@ellie/mod-media/contracts';
import { MODEL_SOURCE, type ModelSource } from '@ellie/mod-models/contracts';
import { PROMPT_BUILDER, type PromptBuilder } from '@ellie/mod-prompt-engine/contracts';
import { PRESET_SOURCE, type PresetSource } from '@ellie/mod-prompt-library/contracts';
import { PRODUCT_READER, type ProductReader } from '@ellie/mod-products/contracts';
import { CUSTOM_TEMPLATE_SOURCE, type CustomTemplateSource } from '@ellie/mod-templates/contracts';
import { DB } from '@ellie/nest-kit';
import { AVATAR_SOURCE, type AvatarSource } from '../contracts';
import { JobCreator } from '../server/job-creator';
import type { JobViews } from '../server/job-views';
import { CarouselPlanningService } from './carousel-planning.service';
import { ChatPlanningService } from './chat-planning.service';
import { PostPlanningService } from './post-planning.service';
import { JOB_VIEWS } from './tokens';

/** The API's JobCreator (Nest DI). All rules live in server/job-creator.ts. */
@Injectable()
export class GenerationService extends JobCreator {
  constructor(
    @Inject(DB) db: DbClient,
    @Inject(CREDIT_LEDGER) ledger: CreditLedger,
    @Inject(MODEL_SOURCE) models: ModelSource,
    @Inject(PRODUCT_READER) products: ProductReader,
    @Inject(PRESET_SOURCE) presets: PresetSource,
    @Inject(PROMPT_BUILDER) prompts: PromptBuilder,
    @Inject(JOB_VIEWS) views: JobViews,
    @Inject(MEDIA_ASSET_READER) assets: MediaAssetReader,
    @Inject(AI_COST_ESTIMATOR) costs: AiCostEstimator,
    @Inject(CREDIT_PRICER) pricer: CreditPricer,
    @Optional() @Inject(AVATAR_SOURCE) avatars?: AvatarSource,
    @Optional() carouselPlanner?: CarouselPlanningService,
    @Optional() chatPlanner?: ChatPlanningService,
    @Optional() postPlanner?: PostPlanningService,
    @Optional() @Inject(CUSTOM_TEMPLATE_SOURCE) customTemplates?: CustomTemplateSource,
  ) {
    super({ db, ledger, models, products, presets, prompts, views, assets, costs, pricer, avatars, carouselPlanner, chatPlanner, postPlanner, customTemplates });
  }
}
