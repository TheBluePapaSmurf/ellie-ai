import { sampleCarouselPlan } from './carousel-planner';
import { sampleChatScript } from './chat-writer';
import { fakeFocusAnswer } from './focus-finder';
import { sampleHeadlines } from './headline-writer';
import { fakeProductDetailsAnswer } from './product-details-reader';
import { fakeLookAnswer } from './product-look-writer';
import { fakeNamingAnswer } from './product-namer';
import { fakePostPlanAnswer } from './post-planner';

/**
 * Answer for a fake text model (AI_FAKE_PROVIDERS): a valid sample plan for the product named in
 * the planner request, without the language (the planner adds it). No network, no cost.
 */
export function fakeCarouselPlanAnswer(request: { prompt: string }): unknown {
  const name = /^Product: (.+)$/m.exec(request.prompt)?.[1] ?? 'Your product';
  const { language: _language, ...plan } = sampleCarouselPlan({ product: { name, brand: '', description: null }, language: 'en' });
  return plan;
}

/** Answer for a fake text model asked for a chat: a valid sample chat for the product, without the language. */
export function fakeChatScriptAnswer(request: { system?: string; prompt: string }): unknown {
  const name = /^Product: (.+)$/m.exec(request.prompt)?.[1] ?? 'Your product';
  const brand = /^Brand: (.+)$/m.exec(request.prompt)?.[1] ?? '';
  const language = /in Dutch/.test(request.system ?? '') ? 'nl' : 'en';
  const { language: _language, ...script } = sampleChatScript({ product: { name, brand, description: null }, language });
  return script;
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
      return { ref, headline: `Still looking for ${name}?`.slice(0, 60), caption: `Meet ${name}: made for your everyday routine. Order today!`, hashtags: ['#newin', '#shopsmall', '#musthave'] };
    }),
  };
}

/** One fake text model for every request type: answers by what the request's schema asks for. */
export function fakeTextModelAnswer(request: { system?: string; prompt: string; responseSchema: Record<string, unknown> }): unknown {
  const properties = (request.responseSchema.properties ?? {}) as Record<string, unknown>;
  if ('boxes' in properties) return fakeFocusAnswer();
  if ('hook_ideeen' in properties) return fakePostPlanAnswer(request);
  if ('currency' in properties) return fakeProductDetailsAnswer(request);
  if ('contactName' in properties) return fakeChatScriptAnswer(request);
  if ('posts' in properties) return fakePostCopyAnswer(request);
  if ('products' in properties) return fakeNamingAnswer(request);
  if ('look' in properties) return fakeLookAnswer(request);
  if ('headlines' in properties) return { headlines: sampleHeadlines(/in Dutch/.test(request.system ?? '') ? 'nl' : 'en') };
  return 'palette' in properties ? fakeBrandStyleAnswer() : fakeCarouselPlanAnswer(request);
}
