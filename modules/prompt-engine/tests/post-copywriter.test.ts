import { describe, expect, it } from 'vitest';
import { fakePostCopyAnswer } from '../api';
import { CAPTION_LINE_MAX, PostCopywriterV1, imageHeadline, normaliseHashtags, oneLineCaption } from '../domain/post-copywriter';

const writer = new PostCopywriterV1();
const posts = [
  { ref: 'e1', product: { name: 'Glow Serum', brand: 'Lumi', description: null }, templateId: 'whatsapp-status', offer: { price: '€ 14,95', deal: '-25%' } },
  { ref: 'e2', product: { name: 'Night Cream', brand: 'Lumi', description: 'Rich' }, templateId: 'product-carousel', offer: null },
];

describe('PostCopywriterV1', () => {
  it('describes every post, its format and the exact offer texts', () => {
    const request = writer.request({ language: 'nl', posts });
    expect(request.system).toContain('Dutch');
    expect(request.prompt).toContain('ref: e1');
    expect(request.prompt).toContain('WhatsApp Status');
    expect(request.prompt).toContain('price € 14,95, -25%');
    expect(request.prompt).toContain('3-slide carousel');
    expect(request.system).toContain('"Nu verkrijgbaar via het winkelmandje"');
  });

  it('always ends a caption with the cart line, once', () => {
    const copy = writer.parse(
      {
        posts: [
          { ref: 'e1', caption: 'Zo fijn! Bestel snel.', hashtags: [] },
          { ref: 'e2', caption: 'Heerlijk. Nu verkrijgbaar via het winkelmandje! 🛒', hashtags: [] },
        ],
      },
      ['e1', 'e2'],
      'nl',
    );
    expect(copy.get('e1')!.caption).toBe('Zo fijn! Bestel snel. Nu verkrijgbaar via het winkelmandje 🛒');
    expect(copy.get('e2')!.caption).toBe('Heerlijk. Nu verkrijgbaar via het winkelmandje! 🛒');
  });

  it('keeps only known refs, normalises hashtags and clips long captions', () => {
    const copy = writer.parse(
      {
        posts: [
          { ref: 'e1', caption: 'Hallo! '.repeat(200), hashtags: ['Glow Skin', '#glowskin', '##Serum', ''] },
          { ref: 'unknown', caption: 'x', hashtags: [] },
          { ref: 'e2', caption: '   ', hashtags: ['#a'] },
        ],
      },
      ['e1', 'e2'],
      'en',
    );
    expect([...copy.keys()]).toEqual(['e1']);
    expect(copy.get('e1')!.caption.length).toBeLessThanOrEqual(CAPTION_LINE_MAX);
    expect(copy.get('e1')!.caption.endsWith('Now available via the shopping cart 🛒')).toBe(true);
    expect(copy.get('e1')!.hashtags).toEqual(['#glowskin', '#serum']);
  });

  it('makes every caption one line and keeps the cart line whole', () => {
    expect(writer.request({ language: 'nl', posts }).system).toContain('exactly ONE line');
    expect(oneLineCaption('Stralende huid in één minuut\n\nNu verkrijgbaar via het winkelmandje', 'nl')).toBe(
      'Stralende huid in één minuut Nu verkrijgbaar via het winkelmandje',
    );
    expect(oneLineCaption('Stralende huid in één minuut', 'nl')).toBe('Stralende huid in één minuut. Nu verkrijgbaar via het winkelmandje 🛒');
    const long = oneLineCaption(`${'Zo zacht en licht. '.repeat(12)}Nu verkrijgbaar via het winkelmandje!`, 'nl')!;
    expect(long.length).toBeLessThanOrEqual(CAPTION_LINE_MAX);
    expect(long).not.toContain('\n');
    expect(long.endsWith('Nu verkrijgbaar via het winkelmandje 🛒')).toBe(true);
    expect(oneLineCaption('  \n ', 'nl')).toBeNull();
  });

  it('answers nothing (instead of throwing) for a malformed answer', () => {
    expect(writer.parse({ nope: true }, ['e1'], 'nl').size).toBe(0);
  });

  it('works with the fake text model', () => {
    const request = writer.request({ language: 'en', posts });
    expect([...writer.parse(fakePostCopyAnswer(request), ['e1', 'e2'], 'en').keys()]).toEqual(['e1', 'e2']);
  });

  it('asks for an on-image headline and keeps it short, clean and optional', () => {
    expect(writer.request({ language: 'nl', posts }).system).toContain('"headline"');
    const copy = writer.parse(
      { posts: [{ ref: 'e1', headline: '"Droge huid in de winter? #glow"', caption: 'Zacht.', hashtags: [] }, { ref: 'e2', caption: 'Fijn.', hashtags: [] }] },
      ['e1', 'e2'],
      'nl',
    );
    expect(copy.get('e1')!.headline).toBe('Droge huid in de winter?');
    expect(copy.get('e2')!.headline).toBeUndefined();
    const long = imageHeadline('Waarom voelt je huid na het douchen altijd zo strak en droog aan, ook in de zomer?')!;
    expect(long.length).toBeLessThanOrEqual(60);
    expect(long.endsWith(' ')).toBe(false);
    expect(imageHeadline('   ')).toBeNull();
  });

  it('keeps three hashtags, the first three the model gave (broadest first)', () => {
    expect(normaliseHashtags(['#fitness', '#gym', '#sport', '#gymlife', '#workout'])).toEqual(['#fitness', '#gym', '#sport']);
  });

  it('asks for exactly three hashtags about this product (kind, use, category), no filler, brands or long compounds', () => {
    const { system, prompt } = new PostCopywriterV1().request({
      language: 'nl',
      posts: [{ ref: 'e1', templateId: 'product-only', product: { name: 'Sportlegging', brand: 'Lumi', description: null } }],
    } as never);
    const text = `${system}
${prompt}`;
    expect(text).toMatch(/exactly 3 hashtags/i);
    expect(text).toMatch(/first the kind of product/i);
    expect(text).toMatch(/never filler tags/i);
    expect(text).toMatch(/no brand names/i);
    expect(text).not.toMatch(/6–10 hashtags/);
  });
});
