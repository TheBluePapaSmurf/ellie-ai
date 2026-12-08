import { Global, Module } from '@nestjs/common';
import { BRAND_STYLE_ANALYST, CAROUSEL_PLANNER, CHAT_WRITER, HEADLINE_WRITER, POST_COPYWRITER, POST_PLANNER, PRODUCT_DETAILS_READER, PRODUCT_LOOK_WRITER, PRODUCT_NAMER, PROMPT_BUILDER } from '../contracts';
import { BrandStyleAnalystV1 } from '../domain/brand-style-analyst';
import { CarouselPlannerV2 } from '../domain/carousel-planner';
import { ChatWriterV1 } from '../domain/chat-writer';
import { HeadlineWriterV2 } from '../domain/headline-writer';
import { PostCopywriterV1 } from '../domain/post-copywriter';
import { PostPlannerV1 } from '../domain/post-planner';
import { ProductDetailsReaderV1 } from '../domain/product-details-reader';
import { ProductLookWriterV1 } from '../domain/product-look-writer';
import { ProductNamerV1 } from '../domain/product-namer';
import { PromptEngine } from '../domain/prompt-engine';

/** Provides the Prompt Engine behind its contract tokens (global, so other modules need no import). */
@Global()
@Module({
  providers: [
    { provide: PROMPT_BUILDER, useValue: new PromptEngine() },
    { provide: CAROUSEL_PLANNER, useValue: new CarouselPlannerV2() },
    { provide: CHAT_WRITER, useValue: new ChatWriterV1() },
    { provide: BRAND_STYLE_ANALYST, useValue: new BrandStyleAnalystV1() },
    { provide: HEADLINE_WRITER, useValue: new HeadlineWriterV2() },
    { provide: PRODUCT_DETAILS_READER, useValue: new ProductDetailsReaderV1() },
    { provide: POST_COPYWRITER, useValue: new PostCopywriterV1() },
    { provide: PRODUCT_NAMER, useValue: new ProductNamerV1() },
    { provide: POST_PLANNER, useValue: new PostPlannerV1() },
    { provide: PRODUCT_LOOK_WRITER, useValue: new ProductLookWriterV1() },
  ],
  exports: [PROMPT_BUILDER, CAROUSEL_PLANNER, CHAT_WRITER, BRAND_STYLE_ANALYST, HEADLINE_WRITER, PRODUCT_DETAILS_READER, POST_COPYWRITER, PRODUCT_NAMER, PRODUCT_LOOK_WRITER, POST_PLANNER],
})
export class PromptEngineApiModule {}

export { fakeBrandStyleAnswer, fakeCarouselPlanAnswer, fakeChatScriptAnswer, fakePostCopyAnswer, fakeTextModelAnswer } from '../domain/fake-answers';
