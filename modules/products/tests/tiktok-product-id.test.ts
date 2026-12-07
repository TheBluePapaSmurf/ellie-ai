import { describe, expect, it } from 'vitest';
import { UpdateProductInput } from '../contracts';

describe('TikTok Shop product id', () => {
  const parse = (value: string) => UpdateProductInput.safeParse({ tiktokProductId: value });

  it('accepts the id, a product link, or nothing', () => {
    expect(parse('1729971075215759363').data?.tiktokProductId).toBe('1729971075215759363');
    expect(parse('https://shop.tiktok.com/view/product/1729971075215759363?region=NL').data?.tiktokProductId).toBe('1729971075215759363');
    expect(parse('  ').data?.tiktokProductId).toBeNull();
  });

  it('refuses anything else', () => {
    expect(parse('abc').success).toBe(false);
    expect(parse('https://vm.tiktok.com/ZGabc/').success).toBe(false);
  });
});
