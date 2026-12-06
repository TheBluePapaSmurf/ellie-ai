import { describe, expect, it } from 'vitest';
import type { ModelSpec } from '@ellie/mod-models/contracts';
import { loadSeedModels } from '@ellie/mod-models/server';
import { loadSeedPresets } from '@ellie/mod-prompt-library/server';
import { findTemplate } from '@ellie/mod-templates/contracts';
import { ChatScript, type PromptInput } from '../contracts';
import { ChatWriterV1, sampleChatScript } from '../domain/chat-writer';
import { fakeTextModelAnswer } from '../domain/fake-answers';
import { PromptEngine } from '../domain/prompt-engine';

const presets = loadSeedPresets();
const models = loadSeedModels();
const OPENAI = models.find((m) => m.key === 'openai-gpt-image-2')! as ModelSpec;
const GOOGLE = models.find((m) => m.key === 'google-gemini-3-1-flash-image')! as ModelSpec;
const template = findTemplate('whatsapp-chat')!;
const engine = new PromptEngine();
const writer = new ChatWriterV1();
const product = { name: 'Set van 3 unisex parfums', brand: 'Aprizo', description: 'Drie eau de parfums van 50 ml: Mula, Invictus en Erba.' };

const script: ChatScript = ChatScript.parse({
  language: 'nl',
  contactName: 'Daan',
  before: [
    { from: 'friend', text: 'Yo man, hoe ruik jij altijd zo lekker?? 👀' },
    { from: 'friend', text: 'Ik heb echt geen geld voor parfums 😩' },
    { from: 'me', text: 'Haha dat is niet zo gek bro 😂' },
    { from: 'me', text: 'Ik heb net deze 3 parfums gescoord bij Aprizo voor €18,97 🔥' },
  ],
  card: { title: 'APRIZO', subtitle: 'Set van 3 parfums (3 × 50 ml)', scene: 'Three perfume bottles on a marble table in warm evening light.' },
  after: [
    { from: 'friend', text: 'Wacht wat?! Alle 3 voor €18,97?? 😳' },
    { from: 'me', text: 'Yes. Tik op het winkelmandje hieronder' },
  ],
});

const input = (overrides: Partial<PromptInput> = {}): PromptInput => ({
  template,
  model: OPENAI,
  product: { ...product, priceCents: 1998, referenceImageIds: ['img-front'] },
  aspectRatio: '9:16',
  quality: 'standard',
  text: { mode: 'none' },
  chat: { script, offer: { price: { kind: 'sale', salePriceCents: 1897 } } },
  ...overrides,
});

describe('whatsapp chat', () => {
  for (const m of [OPENAI, GOOGLE]) {
    it(`prompt / ${m.provider}`, () => {
      expect(engine.build(input({ model: m }), presets)).toMatchSnapshot();
    });
  }

  it('draws every message word for word, in order, with the card between before and after', () => {
    const spec = engine.build(input(), presets);
    const positions = [...script.before.map((m) => m.text), 'a product card message', ...script.after.map((m) => m.text)].map((text) => spec.positive.indexOf(text));
    expect(positions.every((p) => p >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    expect(spec.positive).toContain('"Daan"');
    expect(spec.positive).toContain('"Vandaag"');
    expect(spec.references.map((r) => r.role)).toEqual(['PRODUCT_REFERENCE']);
  });

  it('shows the offer on the card: old price crossed out, new price in the pill', () => {
    const spec = engine.build(input(), presets);
    expect(spec.positive).toContain('the old price "€19,98" small, grey and crossed out');
    expect(spec.positive).toContain('the price "€18,97" in large bold white digits on a rounded orange pill');
    const noOffer = engine.build(input({ chat: { script } }), presets);
    expect(noOffer.positive).not.toContain('orange pill');
  });

  it('needs the chat template and a conversation together', () => {
    expect(() => engine.build(input({ chat: undefined }), presets)).toThrow(/chat template/);
    expect(() => engine.build(input({ template: findTemplate('product-only')! }), presets)).toThrow(/chat template/);
  });
});

describe('chat writer', () => {
  const writerInput = { product, language: 'nl' as const, offer: { price: '€18,97', wasPrice: '€19,98' } };

  it('asks for the story in the chat language and knows the price', () => {
    const request = writer.request(writerInput);
    expect(request.system).toContain('in Dutch');
    expect(request.system).toContain('tap the shopping cart below');
    expect(request.prompt).toContain('now €18,97');
    expect(Object.keys((request.responseSchema.properties ?? {}) as object)).toEqual(['strategy', 'contactName', 'before', 'card', 'after']);
  });

  it('parses an answer, drops the strategy and repairs overlong text', () => {
    const answer = { strategy: { friends: 'x', trigger: 'y', doubt: 'z' }, ...sampleChatScript({ product, language: 'nl' }), language: undefined };
    answer.card = { ...answer.card, title: 'A'.repeat(40) };
    const parsed = writer.parse(answer, 'nl');
    expect(parsed.language).toBe('nl');
    expect(parsed.card.title.length).toBeLessThanOrEqual(30);
    expect('strategy' in parsed).toBe(false);
  });

  it('reviews: allows the offer price, flags other numbers, emoji overload and a wrong last sender', () => {
    expect(writer.review(script, writerInput)).toEqual([]);
    const bad: ChatScript = {
      ...script,
      before: [{ from: 'friend', text: 'Hoe ruik jij zo lekker?? 👀🔥' }, { from: 'friend', text: 'Ik heb geen geld 😩' }],
      after: [{ from: 'me', text: 'Nu 40% korting' }, { from: 'friend', text: 'Echt??' }],
    };
    const notes = writer.review(bad, writerInput).join('\n');
    expect(notes).toMatch(/last message must be from "me"/);
    expect(notes).toMatch(/"me" never answers/);
    expect(notes).toMatch(/uses 40/);
    expect(notes).toMatch(/more than one emoji/);
  });

  it('a fake text model answers with a valid chat', () => {
    const request = writer.request({ product, language: 'nl' });
    expect(() => writer.parse(fakeTextModelAnswer(request), 'nl')).not.toThrow();
  });
});
