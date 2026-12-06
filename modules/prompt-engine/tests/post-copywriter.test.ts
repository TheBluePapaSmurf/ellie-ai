import { describe, expect, it } from 'vitest';
import { fakePostCopyAnswer } from '../api';
import { PostCopywriterV1, normaliseHashtags } from '../domain/post-copywriter';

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
    );
    expect([...copy.keys()]).toEqual(['e1']);
    expect(copy.get('e1')!.caption.length).toBeLessThanOrEqual(600);
    expect(copy.get('e1')!.hashtags).toEqual(['#glowskin', '#serum']);
  });

  it('answers nothing (instead of throwing) for a malformed answer', () => {
    expect(writer.parse({ nope: true }, ['e1']).size).toBe(0);
  });

  it('works with the fake text model', () => {
    const request = writer.request({ language: 'en', posts });
    expect([...writer.parse(fakePostCopyAnswer(request), ['e1', 'e2']).keys()]).toEqual(['e1', 'e2']);
  });

  it('caps hashtags at ten', () => {
    expect(normaliseHashtags(Array.from({ length: 20 }, (_, i) => `tag${i}`))).toHaveLength(10);
  });
});
