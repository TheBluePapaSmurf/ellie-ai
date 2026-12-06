import { Global, Module } from '@nestjs/common';
import { BRAND_STYLE_ANALYST, CAROUSEL_PLANNER, POST_COPYWRITER, PROMPT_BUILDER } from '../contracts';
import { BrandStyleAnalystV1 } from '../domain/brand-style-analyst';
import { CarouselPlannerV1 } from '../domain/carousel-planner';
import { PostCopywriterV1 } from '../domain/post-copywriter';
import { PromptEngine } from '../domain/prompt-engine';

/** Provides the Prompt Engine behind its contract tokens (global, so other modules need no import). */
@Global()
@Module({
  providers: [
    { provide: PROMPT_BUILDER, useValue: new PromptEngine() },
    { provide: CAROUSEL_PLANNER, useValue: new CarouselPlannerV1() },
    { provide: BRAND_STYLE_ANALYST, useValue: new BrandStyleAnalystV1() },
    { provide: POST_COPYWRITER, useValue: new PostCopywriterV1() },
  ],
  exports: [PROMPT_BUILDER, CAROUSEL_PLANNER, BRAND_STYLE_ANALYST, POST_COPYWRITER],
})
export class PromptEngineApiModule {}

export { fakeBrandStyleAnswer, fakeCarouselPlanAnswer, fakePostCopyAnswer, fakeTextModelAnswer } from '../domain/fake-text-model';
