import { sampleCarouselPlan } from './carousel-planner';

/** Free, offline answers for AI_FAKE_PROVIDERS (API and worker). */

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

/** Answer for a fake text model asked for post copy: a simple caption and hashtags per ref. */
export function fakePostCopyAnswer(request: { prompt: string }): unknown {
  const blocks = request.prompt.split(/\n\n/).filter((block) => /^ref: /m.test(block));
  return {
    posts: blocks.map((block) => {
      const ref = /^ref: (.+)$/m.exec(block)![1]!;
      const name = /^Product: (.+)$/m.exec(block)?.[1] ?? 'this product';
      return { ref, caption: `Meet ${name}: made for your everyday routine. Order today!`, hashtags: ['#newin', '#shopsmall', '#musthave'] };
    }),
  };
}

/** One fake text model for every request type: answers by what the request's schema asks for. */
export function fakeTextModelAnswer(request: { prompt: string; responseSchema: Record<string, unknown> }): unknown {
  const properties = (request.responseSchema.properties ?? {}) as Record<string, unknown>;
  if ('palette' in properties) return fakeBrandStyleAnswer();
  if ('posts' in properties) return fakePostCopyAnswer(request);
  return fakeCarouselPlanAnswer(request);
}
