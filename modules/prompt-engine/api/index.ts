import { Global, Module } from '@nestjs/common';
import { BRAND_STYLE_ANALYST, CAROUSEL_PLANNER, HEADLINE_WRITER, PRODUCT_DETAILS_READER, PROMPT_BUILDER } from '../contracts';
import { BrandStyleAnalystV1 } from '../domain/brand-style-analyst';
import { CarouselPlannerV2 } from '../domain/carousel-planner';
import { HeadlineWriterV2 } from '../domain/headline-writer';
import { ProductDetailsReaderV1 } from '../domain/product-details-reader';
import { PromptEngine } from '../domain/prompt-engine';

/** Provides the Prompt Engine behind its contract tokens (global, so other modules need no import). */
@Global()
@Module({
  providers: [
    { provide: PROMPT_BUILDER, useValue: new PromptEngine() },
    { provide: CAROUSEL_PLANNER, useValue: new CarouselPlannerV2() },
    { provide: BRAND_STYLE_ANALYST, useValue: new BrandStyleAnalystV1() },
    { provide: HEADLINE_WRITER, useValue: new HeadlineWriterV2() },
    { provide: PRODUCT_DETAILS_READER, useValue: new ProductDetailsReaderV1() },
  ],
  exports: [PROMPT_BUILDER, CAROUSEL_PLANNER, BRAND_STYLE_ANALYST, HEADLINE_WRITER, PRODUCT_DETAILS_READER],
})
export class PromptEngineApiModule {}

export { fakeBrandStyleAnswer, fakeCarouselPlanAnswer, fakeTextModelAnswer } from '../domain/fake-answers';
