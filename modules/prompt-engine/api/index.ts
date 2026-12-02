import { Global, Module } from '@nestjs/common';
import { BRAND_STYLE_ANALYST, CAROUSEL_PLANNER, PROMPT_BUILDER } from '../contracts';
import { BrandStyleAnalystV1 } from '../domain/brand-style-analyst';
import { CarouselPlannerV1, sampleCarouselPlan } from '../domain/carousel-planner';
import { PromptEngine } from '../domain/prompt-engine';

/** Provides the Prompt Engine behind its contract tokens (global, so other modules need no import). */
@Global()
@Module({
  providers: [
    { provide: PROMPT_BUILDER, useValue: new PromptEngine() },
    { provide: CAROUSEL_PLANNER, useValue: new CarouselPlannerV1() },
    { provide: BRAND_STYLE_ANALYST, useValue: new BrandStyleAnalystV1() },
  ],
  exports: [PROMPT_BUILDER, CAROUSEL_PLANNER, BRAND_STYLE_ANALYST],
})
export class PromptEngineApiModule {}

/**
 * Answer for a fake text model (AI_FAKE_PROVIDERS): a valid sample plan for the product named in
 * the planner request, without the language (the planner adds it). No network, no cost.
 */
export function fakeCarouselPlanAnswer(request: { prompt: string }): unknown {
  const name = /^Product: (.+)$/m.exec(request.prompt)?.[1] ?? 'Your product';
  const { language: _language, ...plan } = sampleCarouselPlan({ product: { name, brand: '', description: null }, language: 'en' });
  return plan;
}

/** Answer for a fake text model asked for a house style: a neutral, valid style. */
export function fakeBrandStyleAnswer(): unknown {
  return {
    palette: { primary: '#1F4E79', secondary: '#7FA7C9', accent: '#E07A2E', text: '#1A1A1A', background: '#F4F1EA' },
    typography: { headline: 'bold geometric sans-serif', body: 'clean regular sans-serif' },
    graphicStyle: 'rounded rectangles, flat colour fills, simple line icons, generous white space',
    mood: 'friendly, clean, trustworthy',
  };
}

/** One fake text model for every request type: answers by what the request's schema asks for. */
export function fakeTextModelAnswer(request: { prompt: string; responseSchema: Record<string, unknown> }): unknown {
  const properties = (request.responseSchema.properties ?? {}) as Record<string, unknown>;
  return 'palette' in properties ? fakeBrandStyleAnswer() : fakeCarouselPlanAnswer(request);
}
