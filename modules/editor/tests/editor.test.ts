import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { solidPng } from '@ellie/ai-providers';
import { loadSeedPresets } from '@ellie/mod-prompt-library/server';
import { SafeAreaData, TypographyData } from '@ellie/mod-prompt-library/contracts';
import { EditDocument } from '../contracts';
import { defaultLayers, wrapText, type TypographyStyle } from '../domain/default-layers';
import { renderEdit } from '../server/renderer';

const presets = loadSeedPresets();
const styles: TypographyStyle[] = presets
  .filter((p) => p.category === 'typography')
  .map((p) => ({ key: p.key, data: TypographyData.parse(p.data) }));
const tiktok = SafeAreaData.parse(presets.find((p) => p.key === 'tiktok-9-16')!.data);

describe('defaultLayers', () => {
  it('creates one styled layer per text, inside the safe area', () => {
    const layers = defaultLayers({ headline: 'Glow in 7 days', price: '€19,99' }, styles, tiktok);
    expect(layers.map((l) => l.role)).toEqual(['headline', 'price']);
    for (const layer of layers) {
      expect(layer.x).toBeGreaterThanOrEqual(tiktok.safeArea.x);
      expect(layer.y).toBeGreaterThanOrEqual(tiktok.safeArea.y);
      expect(layer.y).toBeLessThanOrEqual(tiktok.safeArea.y + tiktok.safeArea.h);
    }
    expect(layers[0]!.font).toBe('display');
    expect(layers[1]!.background).toBe('#F5B841');
    expect(EditDocument.safeParse({ version: 1, layers }).success).toBe(true);
  });

  it('uses the house-style colours when the product has them, always readable', () => {
    const palette = { primary: '#2F5D3A', secondary: '#C9B27C', accent: '#F2C14E', text: '#1B1B1B', background: '#F3EEE3' };
    const [headline, price, cta] = defaultLayers({ headline: 'Perfect schuim', price: '€24,99', cta: 'Shop nu' }, styles, tiktok, palette);
    expect(headline).toMatchObject({ color: '#1B1B1B', background: '#F3EEE3' });
    expect(price).toMatchObject({ background: '#F2C14E', color: '#111111' });
    expect(cta).toMatchObject({ background: '#2F5D3A', color: '#FFFFFF' });
  });

  it('skips empty texts', () => {
    expect(defaultLayers({ headline: '  ' }, styles, tiktok)).toEqual([]);
  });
});

describe('wrapText', () => {
  const measure = (s: string) => s.length * 10;
  it('wraps on word boundaries and keeps explicit line breaks', () => {
    expect(wrapText('one two three four', 100, measure)).toEqual(['one two', 'three four']);
    expect(wrapText('one two three four', 90, measure)).toEqual(['one two', 'three', 'four']);
    expect(wrapText('a\nb', 1000, measure)).toEqual(['a', 'b']);
    expect(wrapText('supercalifragilistic', 50, measure)).toEqual(['supercalifragilistic']);
  });
});

describe('renderEdit', () => {
  it('draws text layers on the original at full resolution', async () => {
    const base = solidPng(576, 1024, [40, 120, 110]);
    const layers = defaultLayers({ headline: 'Whisk like a pro', price: '€24,95' }, styles, tiktok);
    const out = await renderEdit(base, { version: 1, layers }, 'image/png');
    const meta = await sharp(out.data).metadata();
    expect([meta.width, meta.height, out.mimeType]).toEqual([576, 1024, 'image/png']);

    // The badge background must appear in its top padding (above the glyphs, below the box edge).
    const price = layers.find((l) => l.role === 'price')!;
    const fontPx = price.size * 1024;
    const { data } = await sharp(out.data)
      .extract({ left: Math.round(price.x * 576) - 2, top: Math.round(price.y * 1024 - fontPx * 0.7), width: 4, height: 4 })
      .raw()
      .toBuffer({ resolveWithObject: true });
    expect([data[0], data[1], data[2]]).toEqual([0xf5, 0xb8, 0x41]);
  });
});
